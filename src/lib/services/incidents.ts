/**
 * Registre des incidents (v0.127) : ce qui arrive pendant le service hors panne d'équipement (suivie en Maintenance) :
 * réclamation client, accident, casse, vol, sécurité, hygiène, livraison.
 * - Signalé par toute l'équipe (maintenance.report), avec photo facultative et mesures prises sur le moment.
 * - Clos par un responsable (maintenance.manage) avec la suite donnée. Jamais supprimé.
 * - Ce registre interne ne remplace aucune déclaration officielle (accident du travail, plainte…).
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError as IncidentError } from "@/lib/haccp/errors";
import { ACCIDENT_NOTICE, INCIDENT_KINDS, INCIDENT_SEVERITIES, type IncidentKind, type IncidentSeverity } from "@/lib/ops/service";
import { dispatchNotification, membersWith } from "./notification-center";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";
import { proofPhoto } from "./photo-proof";

export { IncidentError };
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);

export const incidentSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  kind: z.enum(INCIDENT_KINDS.map((k) => k.code) as [IncidentKind, ...IncidentKind[]], { message: "Type d'incident invalide" }),
  severity: z.enum(INCIDENT_SEVERITIES.map((k) => k.code) as [IncidentSeverity, ...IncidentSeverity[]], { message: "Gravité invalide" }),
  title: z.string().trim().min(3, "Décrivez l'incident en quelques mots").max(160),
  description: optText(2000),
  actionsTaken: optText(1000),
  /** « HH:MM » aujourd'hui (heure de Paris) ; vide = maintenant. Jamais dans le futur. */
  occurredTime: z.string().optional().nullable().transform((v) => v || null).refine((v) => v === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(v), "Heure invalide (HH:MM)"),
  /** Accident (MET-003) : facultatif, saisi seulement pour le type « accident ». */
  victim: optText(120),
  witnesses: optText(300),
  injury: optText(300),
  care: optText(300),
  stoppage: z.enum(["oui", "non", "inconnu"]).optional().nullable().transform((v) => v ?? null),
});

/** Horodatage Paris « aujourd'hui à HH:MM » (décalage été/hiver pris en compte). */
function parisToday(now: Date, hhmm: string) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
  const guess = new Date(`${day}T${hhmm}:00Z`);
  const shown = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(guess);
  const diff = (Number(shown.slice(0, 2)) * 60 + Number(shown.slice(3, 5))) - (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)));
  const offset = ((diff % 1440) + 1440 + 720) % 1440 - 720;
  return new Date(guess.getTime() - offset * 60_000);
}

export async function reportIncident(ctx: AccessContext, input: z.input<typeof incidentSchema>, photo: Uint8Array | null = null, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.report");
  const d = incidentSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const occurredAt = d.occurredTime ? parisToday(now, d.occurredTime) : now;
  if (occurredAt.getTime() > now.getTime() + 60_000) throw new IncidentError("L'heure de l'incident est dans le futur.");
  const p = proofPhoto(photo);
  const { victim, witnesses, injury, care, stoppage, ...base } = d;
  const accident = d.kind === "accident" ? { victim, witnesses, injury, care, stoppage } : null;
  // MET-003 : accident ou incident grave, responsables (maintenance.manage) et RH (dossier sensible ET gestion de l'équipe) de l'établissement prévenus.
  const urgent = d.kind === "accident" || d.severity === "grave";
  return dbx.transaction(async (tx) => {
    const hr = async () => {
      const manage = new Set(await membersWith(tx, ctx.organizationId, "team.manage", d.establishmentId, ctx.userId));
      return (await membersWith(tx, ctx.organizationId, "team.sensitive", d.establishmentId, ctx.userId)).filter((u) => manage.has(u));
    };
    const to = urgent ? [...new Set([...await membersWith(tx, ctx.organizationId, "maintenance.manage", d.establishmentId, ctx.userId), ...await hr()])] : [];
    const [row] = await tx.insert(schema.incidents).values({ organizationId: ctx.organizationId, establishmentId: d.establishmentId, kind: d.kind, severity: d.severity, title: d.title,
      description: d.description, actionsTaken: d.actionsTaken, occurredAt, photo: p?.data ?? null, photoMime: p?.mime ?? null, reportedBy: ctx.userId, reportedAt: now,
      accident, notifiedUserIds: urgent ? to : null }).returning({ id: schema.incidents.id });
    // Le journal garde le fait et qui a été prévenu, jamais la lésion ni les soins (données de santé).
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "incident.report", entityType: "incident", entityId: row!.id,
      after: { ...base, occurredAt, photo: !!p, accident: accident ? { stoppage } : null, notified: to.length } });
    if (to.length) {
      const [est] = await tx.select({ name: schema.establishments.name }).from(schema.establishments).where(and(eq(schema.establishments.id, d.establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)));
      await dispatchNotification(tx, ctx.organizationId, to, {
        category: "incidents", kind: d.kind === "accident" ? "accident" : "incident_grave",
        title: `${est?.name ?? "Établissement"} : ${d.kind === "accident" ? "accident signalé" : "incident grave signalé"}`,
        body: `${d.title}${d.kind === "accident" ? `. ${ACCIDENT_NOTICE}` : ""}`, href: `/service/incidents?e=${d.establishmentId}`,
      });
    }
    return { ...row!, notified: to.length };
  });
}

const reporter = alias(schema.users, "reporter"), closer = alias(schema.users, "closer");
const cols = () => {
  const i = schema.incidents;
  return { id: i.id, establishmentId: i.establishmentId, kind: i.kind, severity: i.severity, title: i.title, description: i.description, actionsTaken: i.actionsTaken,
    occurredAt: i.occurredAt, status: i.status, reportedAt: i.reportedAt, closedAt: i.closedAt, followUp: i.followUp, hasPhoto: sql<boolean>`${i.photo} IS NOT NULL`,
    by: reporter.displayName, closedBy: closer.displayName, accident: i.accident, notifiedCount: sql<number>`coalesce(cardinality(${i.notifiedUserIds}), 0)::int` };
};
/**
 * Détail d'un accident (lésion, soins, arrêt) : donnée de santé, réservée aux responsables d'exploitation et aux RH
 * (dossier sensible ET gestion de l'équipe). Le comptable, qui a le dossier sensible pour la paie, voit l'incident sans ce détail.
 */
const redact = <T extends { accident: unknown }>(ctx: AccessContext, r: T): T =>
  (hasPermission(ctx, "maintenance.manage") || (hasPermission(ctx, "team.sensitive") && hasPermission(ctx, "team.manage")) ? r : { ...r, accident: null });

export async function listIncidents(ctx: AccessContext, establishmentId: string, opts: { from?: string; to?: string; openOnly?: boolean } = {}, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const i = schema.incidents;
  const rows = await dbx.select(cols()).from(i).innerJoin(reporter, eq(reporter.id, i.reportedBy)).leftJoin(closer, eq(closer.id, i.closedBy))
    .where(and(eq(i.organizationId, ctx.organizationId), eq(i.establishmentId, establishmentId),
      opts.openOnly ? eq(i.status, "ouvert") : undefined,
      opts.from && opts.to ? sql`(${i.occurredAt} AT TIME ZONE 'Europe/Paris')::date BETWEEN ${opts.from}::date AND ${opts.to}::date` : undefined))
    .orderBy(sql`case ${i.status} when 'ouvert' then 0 else 1 end`, desc(i.occurredAt)).limit(500);
  return rows.map((r) => redact(ctx, r));
}

export async function getIncident(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  if (!isUuid(id)) throw new IncidentError("Incident introuvable.");
  const i = schema.incidents;
  const [r] = await dbx.select(cols()).from(i).innerJoin(reporter, eq(reporter.id, i.reportedBy)).leftJoin(closer, eq(closer.id, i.closedBy))
    .where(and(eq(i.id, id), eq(i.organizationId, ctx.organizationId)));
  if (!r) throw new IncidentError("Incident introuvable.");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return redact(ctx, r);
}

export async function closeIncident(ctx: AccessContext, id: string, followUp: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.manage");
  const what = followUp.trim();
  if (what.length < 3) throw new IncidentError("Indiquez la suite donnée.");
  const before = await getIncident(ctx, id, dbx);
  if (before.status === "clos") throw new IncidentError("Cet incident est déjà clos.");
  await dbx.transaction(async (tx) => {
    await tx.update(schema.incidents).set({ status: "clos", closedAt: new Date(), closedBy: ctx.userId, followUp: what.slice(0, 1000) }).where(and(eq(schema.incidents.id, id), eq(schema.incidents.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "incident.close", entityType: "incident", entityId: id, before: { status: before.status }, after: { status: "clos", followUp: what } });
  });
}

export async function readIncidentPhoto(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  if (!isUuid(id)) throw new IncidentError("Photo introuvable.");
  const i = schema.incidents;
  const [r] = await dbx.select({ establishmentId: i.establishmentId, photo: i.photo, mime: i.photoMime }).from(i).where(and(eq(i.id, id), eq(i.organizationId, ctx.organizationId)));
  if (!r || !r.photo || !r.mime) throw new IncidentError("Photo introuvable.");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return { data: r.photo, mime: r.mime };
}
