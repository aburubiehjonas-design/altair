/**
 * Rappels des échéances RH (audit 360°, chantier 16, C16-112). Fin de période d'essai, fin de contrat, titre de séjour, DPAE et
 * visite médicale n'apparaissaient que dans RH › À faire : qui n'ouvrait pas la page n'était prévenu de rien. À partir de 8 h
 * (Paris), chaque responsable de l'équipe reçoit une seule notification par restaurant quand une échéance arrive ou devient
 * pressée. Elle redit ce qui reste à faire et remplace la précédente.
 *
 * Mémoire : le journal d'audit (action rh.deadline_reminder), sans nouvelle table. Une date corrigée relance le rappel.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission } from "@/lib/auth/permissions";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { chacun } from "@/lib/ops/chacun";
import { loadAccessContext, organisationOuverte } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith, reachedSomeone } from "@/lib/services/core/notification-commun";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { rhDeadlines, rhReminderText, type RhDeadline } from "@/lib/team/rh-deadlines";
import { todayParis } from "@/lib/web/scope";

export const RH_REMINDER_KIND = "echeance_rh";
const ACTION = "rh.deadline_reminder";
const FROM_HOUR = 8,
  TO_HOUR = 20;

const E = schema.employees,
  O = schema.organizations,
  L = schema.auditLog;

/** Dernier jour contrôlé par restaurant : le calcul lit toute l'équipe, une fois par jour suffit (refait après un redémarrage). */
const checked = new Map<string, string>();

export async function runRhDeadlineReminders(
  now = new Date(),
  opts: { hour?: number; force?: boolean } = {},
  dbx: DB = defaultDb,
): Promise<{ establishments: number; reminders: number }> {
  const out = { establishments: 0, reminders: 0 };
  if (opts.hour !== undefined && (opts.hour < FROM_HOUR || opts.hour > TO_HOUR)) return out;
  const today = todayParis(now);
  const places = await dbx
    .selectDistinct({
      org: E.organizationId,
      est: E.establishmentId,
      name: schema.establishments.name,
      packs: O.modulePacks,
    })
    .from(E)
    .innerJoin(O, eq(O.id, E.organizationId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, E.establishmentId))
    .where(and(isNull(E.archivedAt), eq(O.isDemo, false), organisationOuverte(E.organizationId)));
  const suite = chacun("échéances RH");
  for (const p of places) {
    if (!opts.force && checked.get(p.est) === today) continue;
    if (!moduleVisible("rh", viewOf({ modulePacks: p.packs }))) continue;
    try {
      const sent = await remindEstablishment(p, today, dbx);
      checked.set(p.est, today);
      if (sent) out.establishments++;
      out.reminders += sent;
    } catch (e) {
      // Un restaurant en échec n'empêche pas les autres d'être prévenus ; il est repris au passage suivant.
      suite.rater(`établissement ${p.est}`, e);
    }
  }
  suite.conclure();
  return out;
}

async function remindEstablishment(p: { org: string; est: string; name: string }, today: string, dbx: DB) {
  const href = `/rh?e=${p.est}`;
  // Ce que chacun a le droit de voir : titres de séjour et visites médicales demandent un droit de plus.
  const people: { userId: string; list: RhDeadline[] }[] = [];
  for (const userId of await membersWith(dbx, p.org, "team.manage", p.est)) {
    const ctx = await loadAccessContext(userId, p.org, dbx);
    if (!ctx || !hasPermission(ctx, "team.view")) continue;
    const { items } = await rhWatch(ctx, p.est, today, dbx, { staffOnly: true });
    people.push({ userId, list: rhDeadlines(items, today) });
  }
  if (!people.length) return 0;
  const own = await dbx
    .select({ id: E.id, userId: E.userId })
    .from(E)
    .where(
      and(
        eq(E.organizationId, p.org),
        inArray(
          E.userId,
          people.map((x) => x.userId),
        ),
      ),
    );
  // Personne n'est prévenu de la fin de son propre essai ou contrat : la direction le lui dit.
  for (const x of people)
    x.list = x.list.filter((d) => !own.some((o) => o.userId === x.userId && o.id === d.employeeId));

  return dbx.transaction(async (tx) => {
    // Deux passages du planificateur en même temps : un seul envoie.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${ACTION}:${p.est}`}))`);
    const ids = [...new Set(people.flatMap((x) => x.list.map((d) => d.employeeId)))];
    const seen = ids.length
      ? await tx
          .select({ id: L.entityId, key: sql<string>`${L.after}->>'key'` })
          .from(L)
          .where(
            and(
              eq(L.organizationId, p.org),
              eq(L.entityType, "employee"),
              eq(L.action, ACTION),
              inArray(L.entityId, ids),
            ),
          )
      : [];
    const done = new Set(seen.map((x) => `${x.id}|${x.key}`));
    const idOf = (d: RhDeadline) => `${d.employeeId}|${d.key}`;
    const told = new Map<string, RhDeadline>();
    // Un seul envoi pour ceux qui voient la même chose : le centre sait alors qui, parmi eux, est en congé.
    const groups = new Map<string, { users: string[]; list: RhDeadline[] }>();
    const nothing: string[] = [];
    for (const { userId, list } of people) {
      if (!list.length) nothing.push(userId);
      if (!list.some((d) => !done.has(idOf(d)))) continue;
      const key = list.map(idOf).join();
      const g = groups.get(key);
      if (g) g.users.push(userId);
      else groups.set(key, { users: [userId], list });
    }
    // Tout est fait : le dernier rappel ne reste pas « non lu ».
    await settleNotifications(tx, p.org, { kinds: [RH_REMINDER_KIND], href, userIds: nothing });
    for (const { users, list } of groups.values()) {
      const fresh = list.filter((d) => !done.has(idOf(d)));
      await settleNotifications(tx, p.org, { kinds: [RH_REMINDER_KIND], href, userIds: users });
      const r = await dispatchNotification(tx, p.org, users, {
        category: "echeances_rh",
        kind: RH_REMINDER_KIND,
        ...rhReminderText(
          fresh,
          list.filter((d) => done.has(idOf(d))),
          p.name,
        ),
        href,
        establishmentId: p.est,
      });
      // Sujet coupé par tous : rien n'est noté, le rappel partira s'il est rallumé.
      if (reachedSomeone(r)) for (const d of fresh) told.set(idOf(d), d);
    }
    for (const d of told.values())
      await writeAudit(tx, {
        organizationId: p.org,
        userId: null,
        action: ACTION,
        entityType: "employee",
        entityId: d.employeeId,
        establishmentId: p.est,
        after: { key: d.key },
        source: "planificateur",
      });
    return told.size;
  });
}
