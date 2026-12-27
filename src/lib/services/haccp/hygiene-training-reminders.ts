/**
 * Recyclage de la formation hygiène (audit 360°, chantier 16, C16-118). HACCP › Personnel dit « ALTAIR vous prévient à la date
 * que vous fixez » et rien ne partait. À partir de 8 h (Paris), une seule notification par restaurant le jour choisi, aux
 * personnes qui gèrent l'HACCP. Une date changée relance le rappel ; une formation plus récente l'annule.
 *
 * Mémoire : le journal d'audit (action haccp.hygiene_training.reminder), sans nouvelle table.
 */
import { organisationOuverte } from "@/lib/services/core/access";
import { and, asc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { aLieu } from "@/lib/format/lieu";
import { pluriel } from "@/lib/format/pluriel";
import { chacun } from "@/lib/ops/chacun";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith, reachedSomeone } from "@/lib/services/core/notification-commun";
import { todayParis } from "@/lib/web/scope";

export const HYGIENE_TRAINING_KIND = "formation_hygiene";
const ACTION = "haccp.hygiene_training.reminder";
const FROM_HOUR = 8,
  TO_HOUR = 20;
/** Date passée depuis plus longtemps (reprise d'un ancien fichier) : la page le montre, pas de notification. */
const LATE_DAYS = 30;

/**
 * Restaurants où personne ne reçoit ce sujet, avec le jour de l'essai (C16-128) : un essai par jour suffit. Refait à chaque
 * passe, il écrivait une ligne « non envoyé » par personne et par canal toutes les 15 minutes dans l'historique.
 */
const unheard = new Map<string, string>();

export async function runHygieneTrainingReminders(
  now = new Date(),
  opts: { hour?: number } = {},
  dbx: DB = defaultDb,
): Promise<number> {
  if (opts.hour !== undefined && (opts.hour < FROM_HOUR || opts.hour > TO_HOUR)) return 0;
  const today = todayParis(now);
  const T = schema.employeeTrainings,
    E = schema.employees,
    C = schema.employeeContracts,
    P = schema.establishments,
    O = schema.organizations,
    L = schema.auditLog;
  const due = (tx: Pick<DB, "select">, est?: string) =>
    tx
      .select({
        id: T.id,
        on: T.validUntil,
        org: T.organizationId,
        est: P.id,
        place: P.name,
        first: E.firstName,
        last: E.lastName,
      })
      .from(T)
      .innerJoin(E, eq(E.id, T.employeeId))
      .innerJoin(P, eq(P.id, E.establishmentId))
      .innerJoin(O, eq(O.id, T.organizationId))
      .where(
        and(
          est ? eq(P.id, est) : undefined,
          eq(T.category, "hygiene"),
          eq(T.status, "realisee"),
          lte(T.validUntil, today),
          gte(T.validUntil, addDays(today, -LATE_DAYS)),
          isNull(E.archivedAt),
          // Contrat fini sans autre à venir, fiche encore active : même règle que `leftOn` (C06-206).
          sql`(not exists (select 1 from ${C} c where c.employee_id = ${T.employeeId} and c.end_date < ${today}::date
              and c.end_reason is distinct from 'avenant')
            or exists (select 1 from ${C} c where c.employee_id = ${T.employeeId}
              and (c.end_date is null or c.end_date >= ${today}::date)))`,
          eq(O.isDemo, false),
          organisationOuverte(T.organizationId),
          sql`not exists (select 1 from ${T} n where n.employee_id = ${T.employeeId} and n.category = 'hygiene'
            and n.status = 'realisee' and n.id <> ${T.id} and (n.done_on, n.created_at) > (${T.doneOn}, ${T.createdAt}))`,
          sql`not exists (select 1 from ${L} l where l.organization_id = ${T.organizationId} and l.action = ${ACTION}
            and l.entity_type = 'employee_training' and l.entity_id = ${T.id}::text and l.after->>'on' = ${T.validUntil}::text)`,
        ),
      )
      .orderBy(asc(E.lastName), asc(E.firstName));
  let sent = 0;
  const suite = chacun("formation hygiène");
  for (const est of new Set((await due(dbx)).map((r) => r.est))) {
    if (unheard.get(est) === today) continue;
    try {
      await dbx.transaction(async (tx) => {
        // Deux passages du planificateur en même temps : un seul envoie.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${ACTION}:${est}`}))`);
        const rows = await due(tx, est);
        if (!rows.length) return;
        const { org, place } = rows[0]!;
        const names = rows.map((r) => `${r.first} ${r.last}`.trim());
        const r = await dispatchNotification(tx, org, await membersWith(tx, org, "haccp.manage", est), {
          category: "hygiene",
          kind: HYGIENE_TRAINING_KIND,
          title:
            rows.length === 1
              ? `Formation hygiène à renouveler : ${names[0]}`
              : `${pluriel(rows.length, "formation")} hygiène à renouveler ${aLieu(place)}`,
          body: rows.length === 1 ? "C'est la date de rappel que vous avez choisie." : names.join(", "),
          href: `/haccp/personnel?e=${est}`,
          establishmentId: est,
        });
        // Module fermé ou sujet coupé par tous : rien n'est noté, le rappel partira s'il est rallumé à temps.
        if (!reachedSomeone(r)) {
          unheard.set(est, today);
          return;
        }
        for (const t of rows)
          await writeAudit(tx, {
            organizationId: org,
            userId: null,
            action: ACTION,
            entityType: "employee_training",
            entityId: t.id,
            establishmentId: est,
            after: { on: t.on },
            source: "planificateur",
          });
        sent++;
      });
    } catch (e) {
      suite.rater(`établissement ${est}`, e);
    }
  }
  suite.conclure();
  return sent;
}
