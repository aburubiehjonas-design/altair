/**
 * Disponibilités ouvertes sur deux écrans (la fiche chez le responsable, Mon espace chez le salarié) : le dernier à
 * enregistrer remettait l'ancienne valeur des jours changés par l'autre, sans le dire (appli Planning, tour 43). Règle pure.
 */
export type AvailabilityValue = {
  weekday: number;
  status: string;
  fromTime?: string | null;
  toTime?: string | null;
  note?: string | null;
};

/** Même jour, dit pareil : l'heure et la remarque comptent, un créneau vide aussi. */
const same = (a: AvailabilityValue, b: AvailabilityValue) =>
  a.status === b.status &&
  (a.status !== "partiel" ||
    ((a.fromTime ?? "").slice(0, 5) === (b.fromTime ?? "").slice(0, 5) &&
      (a.toTime ?? "").slice(0, 5) === (b.toTime ?? "").slice(0, 5))) &&
  (a.note ?? "").trim() === (b.note ?? "").trim();

/** Jours affichés à l'ouverture du formulaire, envoyés avec lui. */
export const shownAvailability = (days: readonly AvailabilityValue[]): string =>
  JSON.stringify(days.map((d) => [d.weekday, d.status, d.fromTime ?? "", d.toTime ?? "", d.note ?? ""]));

/** Illisible ou absent (ancienne page encore ouverte) : null, tout est alors enregistré comme envoyé. */
export function readShownAvailability(raw: unknown): AvailabilityValue[] | null {
  if (typeof raw !== "string" || !raw || raw.length > 5_000) return null;
  try {
    const rows = JSON.parse(raw) as unknown;
    if (!Array.isArray(rows)) return null;
    return rows.map((r) => {
      const [weekday, status, fromTime, toTime, note] = r as unknown[];
      if (typeof weekday !== "number") throw new Error("jour illisible");
      return {
        weekday,
        status: String(status),
        fromTime: String(fromTime ?? ""),
        toTime: String(toTime ?? ""),
        note: String(note ?? ""),
      };
    });
  } catch {
    return null;
  }
}

/** Jours que la personne a changés à l'écran ; les autres gardent ce qui est enregistré. */
export function changedAvailability<T extends AvailabilityValue>(
  sent: readonly T[],
  shown: readonly AvailabilityValue[] | null,
): T[] {
  if (!shown) return [...sent];
  return sent.filter((d) => {
    const before = shown.find((x) => x.weekday === d.weekday);
    return !before || !same(d, before);
  });
}
