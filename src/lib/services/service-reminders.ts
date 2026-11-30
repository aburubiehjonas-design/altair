/**
 * Rappels automatiques des check-lists en retard (v0.119), lancés par le planificateur toutes les 15 minutes.
 * - Dès l'heure limite passée : notification (cloche) aux personnes désignées par le planning du jour.
 * - 30 minutes plus tard, toujours pas faite : relance aux responsables de l'établissement (droit haccp.manage).
 * - Personne au planning ce jour-là (établissement fermé) : aucun rappel.
 * - Une seule notification par personne, par check-list et par jour (repérée dans les notifications elles-mêmes).
 * Lecture seule des check-lists et du planning ; seules des notifications sont écrites, comme les automatisations.
 */
import { and, eq, isNull, isNotNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { checklistReminderStage, dutyLabel } from "@/lib/ops/service";
import { parisHHMM } from "@/lib/team/clock";
import { loadAccessContext } from "./access";
import { checklistDuties, dayRoster } from "./service-day";

export const CHECKLIST_LATE_KIND = "checklist_retard";
export const CHECKLIST_ESCALATION_KIND = "checklist_relance";

const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
/** Contexte technique du planificateur : lecture de l'organisation entière, jamais utilisé pour écrire des données métier. */
const systemCtx = (organizationId: string): AccessContext => ({ userId: "00000000-0000-0000-0000-000000000000", organizationId, role: "owner", establishmentIds: null });

/** Responsables à relancer : membres actifs ayant haccp.manage sur l'établissement (droits personnalisés compris). */
async function managersOf(organizationId: string, establishmentId: string, dbx: DB): Promise<string[]> {
  const rows = await dbx.select({ userId: schema.memberships.userId }).from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(and(eq(schema.memberships.organizationId, organizationId), isNull(schema.users.disabledAt)));
  const out: string[] = [];
  for (const r of rows) {
    const ctx = await loadAccessContext(r.userId, organizationId, dbx);
    if (!ctx || !hasPermission(ctx, "haccp.manage")) continue;
    if (ctx.establishmentIds && !ctx.establishmentIds.includes(establishmentId)) continue;
    out.push(r.userId);
  }
  return out;
}

/** Une notification par personne, par sorte, par lien et par jour de Paris. Renvoie true si elle vient d'être créée. */
async function notifyOnce(dbx: DB, n: { organizationId: string; userId: string; kind: string; title: string; body: string; href: string }, day: string) {
  const N = schema.notifications;
  const [seen] = await dbx.select({ id: N.id }).from(N).where(and(eq(N.organizationId, n.organizationId), eq(N.userId, n.userId), eq(N.kind, n.kind), eq(N.href, n.href),
    sql`(${N.createdAt} AT TIME ZONE 'Europe/Paris')::date = ${day}::date`)).limit(1);
  if (seen) return false;
  await dbx.insert(N).values({ organizationId: n.organizationId, userId: n.userId, kind: n.kind, title: n.title.slice(0, 200), body: n.body.slice(0, 500), href: n.href });
  return true;
}

/** Une passe pour un établissement. */
export async function remindLateChecklists(organizationId: string, establishmentId: string, now: Date = new Date(), dbx: DB = defaultDb) {
  const res = { reminded: 0, escalated: 0 };
  const ctx = systemCtx(organizationId);
  const day = parisDay(now), nowTime = parisHHMM(now);
  const roster = await dayRoster(ctx, establishmentId, day, dbx);
  if (!roster.length) return res;
  const duties = await checklistDuties(ctx, establishmentId, day, now, dbx, roster);
  let managers: string[] | null = null;
  for (const d of duties) {
    const stage = checklistReminderStage(d.template.dueBy, !!d.run, nowTime);
    if (!stage) continue;
    const href = `/haccp/checklists/${d.template.id}`;
    const designated = [...new Set(d.people.map((p) => p.userId).filter((u): u is string => !!u))];
    for (const userId of designated) {
      if (!(await loadAccessContext(userId, organizationId, dbx))) continue;
      if (await notifyOnce(dbx, { organizationId, userId, kind: CHECKLIST_LATE_KIND, href,
        title: `Check-list à faire : ${d.template.name}`, body: `Prévue avant ${d.template.dueBy}. Elle vous revient d'après le planning du jour.` }, day)) res.reminded++;
    }
    // Personne de désigné avec un compte : les responsables sont prévenus tout de suite.
    if (stage === "relance" || !designated.length) {
      managers ??= await managersOf(organizationId, establishmentId, dbx);
      for (const userId of managers) {
        if (designated.includes(userId)) continue;
        if (await notifyOnce(dbx, { organizationId, userId, kind: CHECKLIST_ESCALATION_KIND, href,
          title: `Check-list en retard : ${d.template.name}`, body: `Prévue avant ${d.template.dueBy}, toujours pas faite. Désigné(s) : ${dutyLabel(d.people, d.template.team)}.` }, day)) res.escalated++;
      }
    }
  }
  return res;
}

/** Passe du planificateur : tous les établissements actifs des organisations non suspendues ayant une check-list avec heure limite. */
export async function runChecklistReminders(now: Date = new Date(), dbx: DB = defaultDb) {
  const t = schema.checklistTemplates;
  const targets = await dbx.selectDistinct({ organizationId: t.organizationId, establishmentId: t.establishmentId }).from(t)
    .innerJoin(schema.organizations, eq(schema.organizations.id, t.organizationId))
    .where(and(isNull(t.archivedAt), isNotNull(t.dueBy), isNull(schema.organizations.suspendedAt)));
  const total = { reminded: 0, escalated: 0 };
  for (const x of targets) {
    try {
      const r = await remindLateChecklists(x.organizationId, x.establishmentId, now, dbx);
      total.reminded += r.reminded; total.escalated += r.escalated;
    } catch (e) { console.error("[rappels check-lists]", x.establishmentId, e); }
  }
  return total;
}
