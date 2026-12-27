/**
 * Embauches, d'après les contrats d'un salarié : ce qui se déclare (DPAE), depuis quand il travaille sans interruption, ses
 * entrées et ses sorties. Module pur.
 */
import { isActiveOn } from "./hr";
import { addDays } from "./planning";

/** Ni salariés, ni déclarés à l'embauche : convention de stage et dirigeant non salarié. */
const NOT_EMPLOYED: ReadonlySet<string> = new Set(["stage", "dirigeant"]);
export const isEmployment = (kind: string) => !NOT_EMPLOYED.has(kind);

interface Employment {
  id: string;
  amendsId: string | null;
  kind: string;
  position: string;
  startDate: string;
  endDate: string | null;
}

const dayBefore = (day: string) => addDays(day, -1);

/** Ce que `c` continue : le contrat qu'il modifie, ou le contrat de travail encore en vigueur la veille de son début. */
const previousOf = <C extends Employment>(own: readonly C[], c: C): C | null =>
  c.amendsId
    ? (own.find((o) => o.id === c.amendsId) ?? null)
    : (own
        .filter((o) => isEmployment(o.kind) && o.startDate < c.startDate && isActiveOn(o, dayBefore(c.startDate)))
        .sort((a, b) => b.startDate.localeCompare(a.startDate))[0] ?? null);

const samePost = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Embauche que la DPAE doit déclarer pour ce contrat. Un CDD renouvelé, ou suivi d'un CDI, au même poste et sans interruption
 * n'en demande pas de nouvelle (réponse de l'URSSAF citée par SVP, 28/03/2023, lue le 27/12/2026) : c'est celle du premier
 * contrat qui compte (C12-189). Un extra se déclare à chaque contrat.
 */
export function declaredHire<C extends Employment>(own: readonly C[], c: C): C {
  let cur = c;
  for (let i = 0; i < 200; i++) {
    const before = previousOf(own, cur);
    if (!before || (!cur.amendsId && (cur.kind === "extra" || !samePost(before.position, cur.position)))) return cur;
    cur = before;
  }
  return cur;
}

/** Premier jour de travail sans interruption jusqu'à ce contrat : les délais de visite médicale partent de là (C12-190). */
export function employedSince<C extends Employment>(own: readonly C[], c: C): string {
  let cur = c;
  for (let i = 0; i < 200; i++) {
    const before = previousOf(own, cur);
    if (!before) break;
    cur = before;
  }
  return cur.startDate;
}

/**
 * Entrées et sorties d'un salarié entre deux dates, sans doublon et dans l'ordre : un contrat qui prend la suite d'un autre
 * n'est pas une entrée, une fin suivie d'un contrat dès le lendemain n'est pas une sortie (C12-191). Un stage n'est pas un
 * emploi : le contrat de travail qui le suit est une entrée (C12-228).
 */
export function movesBetween<C extends Employment>(own: readonly C[], from: string, to: string) {
  const within = (d: string | null): d is string => !!d && d >= from && d <= to;
  const days = (l: (string | null)[]) => [...new Set(l.filter(within))].sort();
  const continues = (o: C, c: C) =>
    o.id !== c.id &&
    o.startDate < c.startDate &&
    isActiveOn(o, dayBefore(c.startDate)) &&
    (isEmployment(o.kind) || !isEmployment(c.kind));
  return {
    entries: days(own.filter((c) => !c.amendsId && !own.some((o) => continues(o, c))).map((c) => c.startDate)),
    exits: days(
      own
        .filter(
          (c) =>
            !own.some(
              (o) => o.id !== c.id && o.startDate > c.startDate && !!c.endDate && dayBefore(o.startDate) <= c.endDate,
            ),
        )
        .map((c) => c.endDate),
    ),
  };
}
