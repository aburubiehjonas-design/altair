/** Jours d'ouverture retenus par les contrôles HACCP : réglages, planning et congés. */
import { parAffichage } from "@/lib/cache/par-affichage";
import { fermeturesPassees } from "@/lib/services/haccp/reglages-passes";
import { inArray, sql, and, eq, isNull, gte, lte } from "drizzle-orm";
import { type DB, schema } from "@/lib/db/pool";
import { openFromSettings } from "@/lib/haccp/opening";
import { addDaysIso } from "@/lib/haccp/kitchen-labels";
import { joursTravailles } from "@/lib/services/haccp/haccp-activite";

/**
 * Jours « ouverts » d'après le planning, quand aucun jour n'est réglé : une semaine (lundi-dimanche) sans aucun créneau
 * est ouverte (planning pas encore fait) ; dans une semaine planifiée, un jour sans créneau n'est fermé que si rien n'y a
 * été fait : un relevé, un nettoyage, une liste, une réception, un pointage ou une vente le rouvre (C-01, audit 21/12).
 */
export async function openOnDay(dbx: DB, establishmentId: string, day: string): Promise<boolean> {
  return (await openDaysOf(dbx, [establishmentId], [day])).has(`${establishmentId}|${day}`);
}

const weekOf = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
};

/**
 * Même règle pour plusieurs jours ou plusieurs établissements : les couples ouverts, sous la forme « établissement|jour ».
 * Réglages et planning sont lus une seule fois ; un dossier de six mois posait plus de trois cents questions à la base.
 */
export async function openDaysOf(
  dbx: DB,
  establishmentIds: readonly string[],
  days: readonly string[],
): Promise<Set<string>> {
  // Une page HACCP pose cinq fois la même question (C12-318) ; chaque appelant reçoit sa propre liste.
  const jours = await parAffichage(dbx, ["jours ouverts", ...establishmentIds, "", ...days], () =>
    lireJoursOuverts(dbx, establishmentIds, days),
  );
  return new Set(jours);
}

async function lireJoursOuverts(
  dbx: DB,
  establishmentIds: readonly string[],
  days: readonly string[],
): Promise<Set<string>> {
  const out = new Set<string>();
  if (!establishmentIds.length || !days.length) return out;
  // Jours d'ouverture réglés (H-06) : « On est ouvert » du jour d'abord, puis les fermetures exceptionnelles (HACCP-01)
  // et les jours de fermeture habituels ; sinon le planning.
  const HS = schema.haccpDaySettings;
  const settings = new Map(
    (
      await dbx
        .select({
          est: HS.establishmentId,
          org: HS.organizationId,
          closed: HS.closedWeekdays,
          openOn: HS.openOn,
          openDays: HS.openDays,
          closures: HS.closures,
        })
        .from(HS)
        .where(inArray(HS.establishmentId, [...establishmentIds]))
    ).map((x) => [x.est, x]),
  );
  const closedAt = await fermeturesPassees(
    dbx,
    [...new Set([...settings.values()].map((x) => x.org))],
    [...settings.keys()],
    [...days].sort()[0]!,
  );
  const unset: { est: string; day: string }[] = [];
  for (const est of establishmentIds)
    for (const day of days) {
      const st = settings.get(est);
      const rule = openFromSettings(st ? { ...st, closed: closedAt(est, day, st.closed) } : null, day);
      if (rule) out.add(`${est}|${day}`);
      else if (rule === null) unset.push({ est, day });
    }
  if (unset.length) await openByPlanning(dbx, unset, out);
  await sansLesConges(dbx, establishmentIds, days, settings, out);
  return out;
}

/** Aucun jour réglé : le planning, puis ce qui a été fait, disent si le restaurant a ouvert. */
async function openByPlanning(dbx: DB, unset: { est: string; day: string }[], out: Set<string>) {
  const weeks = unset.map((x) => weekOf(x.day)).sort();
  const sh = schema.shifts;
  // Semaines entières (lundi-dimanche) : l'index (établissement, date) ne lit que cette période.
  const planned = await dbx
    .selectDistinct({ est: sh.establishmentId, day: sql<string>`${sh.date}::text` })
    .from(sh)
    .where(
      and(
        inArray(sh.establishmentId, [...new Set(unset.map((x) => x.est))]),
        sql`${sh.date} between ${weeks[0]!}::date and ${weeks.at(-1)!}::date + 6`,
      ),
    );
  const onDay = new Set(planned.map((p) => `${p.est}|${p.day}`)),
    inWeek = new Set(planned.map((p) => `${p.est}|${weekOf(p.day)}`));
  // Une lecture par établissement pour tous ses jours hors planning, et non une par jour.
  const libres = new Map<string, string[]>();
  for (const { est, day } of unset)
    if (!inWeek.has(`${est}|${weekOf(day)}`) || onDay.has(`${est}|${day}`)) out.add(`${est}|${day}`);
    else libres.set(est, [...(libres.get(est) ?? []), day]);
  for (const [est, jours] of libres) for (const day of await joursTravailles(dbx, est, jours)) out.add(`${est}|${day}`);
}

/** Une privatisation ferme les réservations un jour ou deux, cuisine ouverte ; à partir de trois jours de suite, ce sont des congés. */
const CONGES_JOURS = 3;

/**
 * Congés notés seulement dans Réservations (C16-273) : les relevés étaient réclamés chaque jour à un restaurant fermé, téléphone et
 * e-mail compris. Fermé si trois jours de suite ou plus y sont notés fermés, sans créneau au planning, sans rien de fait ce jour-là,
 * et si personne n'a touché « On est ouvert ». Retire ces jours de `out`.
 */
async function sansLesConges(
  dbx: DB,
  establishmentIds: readonly string[],
  days: readonly string[],
  settings: ReadonlyMap<string, { openOn: string | null; openDays: string[] | null }>,
  out: Set<string>,
) {
  if (!out.size) return;
  const X = schema.reservationExceptions,
    sh = schema.shifts;
  const sorted = [...days].sort();
  const [from, to] = [addDaysIso(sorted[0]!, 1 - CONGES_JOURS), addDaysIso(sorted.at(-1)!, CONGES_JOURS - 1)];
  const noted = new Set(
    (
      await dbx
        .select({ est: X.establishmentId, day: X.day })
        .from(X)
        .where(
          and(
            inArray(X.establishmentId, [...establishmentIds]),
            eq(X.closed, true),
            isNull(X.serviceId),
            gte(X.day, from),
            lte(X.day, to),
          ),
        )
    ).map((x) => `${x.est}|${x.day}`),
  );
  if (!noted.size) return;
  const inLeave = (est: string, day: string) => {
    if (!noted.has(`${est}|${day}`)) return false;
    let run = 1;
    for (const step of [-1, 1])
      for (let d = addDaysIso(day, step); run < CONGES_JOURS && noted.has(`${est}|${d}`); d = addDaysIso(d, step))
        run++;
    return run >= CONGES_JOURS;
  };
  const maybe = establishmentIds.flatMap((est) =>
    days
      .filter((day) => {
        const st = settings.get(est);
        const saidOpen = st?.openOn === day || !!st?.openDays?.includes(day);
        return out.has(`${est}|${day}`) && !saidOpen && inLeave(est, day);
      })
      .map((day) => ({ est, day })),
  );
  if (!maybe.length) return;
  const planned = new Set(
    (
      await dbx
        .selectDistinct({ est: sh.establishmentId, day: sql<string>`${sh.date}::text` })
        .from(sh)
        .where(
          and(
            inArray(sh.establishmentId, [...establishmentIds]),
            inArray(
              sh.date,
              maybe.map((m) => m.day),
            ),
          ),
        )
    ).map((x) => `${x.est}|${x.day}`),
  );
  for (const { est, day } of maybe)
    if (!planned.has(`${est}|${day}`) && !(await activityOnDay(dbx, est, day))) out.delete(`${est}|${day}`);
}

/** Quelque chose a été fait ce jour-là dans l'établissement (enregistrement HACCP, pointage ou vente). */
const activityOnDay = async (dbx: DB, establishmentId: string, day: string) =>
  (await joursTravailles(dbx, establishmentId, [day])).has(day);
