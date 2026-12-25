/**
 * Accidents du travail à déclarer (audit 360°, chantier 06, tour 43). L'employeur déclare un accident à la CPAM dans les
 * 48 heures, dimanches et jours fériés non comptés. ALTAIR ne déclare rien et ne sait pas si c'est fait : il le rappelle
 * quelques jours, puis se tait. Un accident bénin suivi d'un arrêt n'est plus bénin : la ligne du registre le dit.
 * Vérifié le 25/12/2026 : INRS (registre des accidents bénins) et CCI Paris Île-de-France (gestion des accidents).
 */
import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

const L = schema.absenceRequests,
  E = schema.employees;

/** Le délai de 48 heures, avec un dimanche et un jour férié au milieu. */
const REMIND_DAYS = 4;
/** Un arrêt repris d'un ancien logiciel n'est pas un accident qui vient d'arriver. */
const RECENT_DAYS = 30;
/** Au-delà, un nouvel arrêt vient sans doute d'un autre accident. */
const LINK_DAYS = 90;

/** Déjà accepté, ou déclaré par le salarié et pas encore lu : dans les deux cas l'employeur est informé. */
const KNOWN = ["acceptee", "en_attente"];

/** Date du dernier arrêt pour accident (travail ou trajet) noté ces derniers jours, sans la personne. L'appelant vérifie les droits. */
export async function stopToDeclare(
  organizationId: string,
  establishmentId: string,
  now: Date,
  today: string,
  dbx: DB,
): Promise<string | null> {
  const [r] = await dbx
    .select({ on: sql<string | null>`max(${L.startDate})::text` })
    .from(L)
    .innerJoin(E, eq(E.id, L.employeeId))
    .where(
      and(
        eq(L.organizationId, organizationId),
        eq(E.establishmentId, establishmentId),
        inArray(L.kind, ["accident_travail", "accident_trajet"]),
        inArray(L.status, KNOWN),
        gte(L.createdAt, new Date(now.getTime() - REMIND_DAYS * 86_400_000)),
        gte(L.startDate, sql`${today}::date - ${RECENT_DAYS}::int`),
        lte(L.startDate, today),
        // La prolongation d'un arrêt ne se déclare pas une seconde fois.
        sql`not exists (select 1 from absence_requests p where p.employee_id = ${L.employeeId} and p.id <> ${L.id} and p.kind = ${L.kind} and p.status in ('acceptee', 'en_attente') and p.start_date < ${L.startDate} and p.end_date >= ${L.startDate} - 4)`,
      ),
    );
  return r?.on ?? null;
}

/** Accidents bénins suivis d'un arrêt « accident du travail » du même salarié : numéro de la ligne et début de l'arrêt. */
export async function stopsAfterAccidents(
  organizationId: string,
  accidents: readonly { id: string; employeeId: string | null; occurredOn: string; cancelledAt: Date | null }[],
  dbx: DB,
): Promise<Map<string, string>> {
  const live = accidents.filter((a) => a.employeeId && !a.cancelledAt);
  const out = new Map<string, string>();
  if (!live.length) return out;
  const stops = await dbx
    .select({ employeeId: L.employeeId, on: L.startDate })
    .from(L)
    .where(
      and(
        eq(L.organizationId, organizationId),
        eq(L.kind, "accident_travail"),
        inArray(L.status, KNOWN),
        inArray(L.employeeId, [...new Set(live.map((a) => a.employeeId!))]),
      ),
    )
    .orderBy(asc(L.startDate));
  const limit = (on: string) =>
    new Date(Date.parse(`${on}T00:00:00Z`) + LINK_DAYS * 86_400_000).toISOString().slice(0, 10);
  // Du plus récent au plus ancien : un arrêt appartient au dernier accident qui le précède, pas à tous.
  const taken = new Set<string>();
  for (const a of [...live].sort((x, y) => y.occurredOn.localeCompare(x.occurredOn))) {
    const mine = stops.filter(
      (s) =>
        s.employeeId === a.employeeId &&
        s.on >= a.occurredOn &&
        s.on <= limit(a.occurredOn) &&
        !taken.has(`${s.employeeId}${s.on}`),
    );
    for (const s of mine) taken.add(`${s.employeeId}${s.on}`);
    if (mine[0]) out.set(a.id, mine[0].on);
  }
  return out;
}
