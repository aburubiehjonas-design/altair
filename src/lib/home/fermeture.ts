import { frDate } from "@/lib/home/dates";
import { addDaysIso } from "@/lib/reports/period";

/** Restaurant fermé aujourd'hui, et dernier jour de sa fermeture (`null` : au-delà de ce qui a été lu). */
export type Fermeture = { id: string; name: string; until: string | null };

/** Jours de fermeture lus après aujourd'hui : assez pour des congés annuels. */
export const HORIZON_FERMETURE = 60;

/** Fermetures notées (congés, travaux) qui couvrent aujourd'hui ; le jour de repos habituel n'en est pas une. */
export function fermeturesDuJour(
  places: readonly { id: string; name: string }[],
  closed: readonly { establishmentId: string; date: string }[],
  today: string,
): Fermeture[] {
  const jours = new Set(closed.map((c) => `${c.establishmentId}|${c.date}`));
  const fin = addDaysIso(today, HORIZON_FERMETURE);
  return places.flatMap(({ id, name }) => {
    if (!jours.has(`${id}|${today}`)) return [];
    let until = today;
    while (until < fin && jours.has(`${id}|${addDaysIso(until, 1)}`)) until = addDaysIso(until, 1);
    return [{ id, name, until: until < fin ? until : null }];
  });
}

/**
 * Une phrase par date de réouverture. « Personne » et « Aucune ce jour » se lisaient comme un oubli pendant les congés du
 * restaurant (audit 360°, chantier 08, tour 71). Les noms seulement quand la personne suit plusieurs restaurants.
 */
export function phrasesFermeture(fermes: readonly Fermeture[], today: string, several: boolean): string[] {
  const groupes = new Map<string | null, string[]>();
  for (const f of fermes) groupes.set(f.until, [...(groupes.get(f.until) ?? []), f.name]);
  return [...groupes].map(([until, noms]) => {
    const ferme = several && noms.length > 1 ? "Fermés" : "Fermé";
    const quand =
      until === today
        ? `${ferme} aujourd'hui`
        : until
          ? `${ferme} jusqu'au ${frDate(until, "long")} inclus`
          : `${ferme} pour plusieurs semaines`;
    return several ? `${quand} : ${noms.join(", ")}` : quand;
  });
}
