import { pluriel } from "@/lib/format/pluriel";

type Slot = { hour: number; count: number; open: number };

const quoi = (x: Slot) =>
  [x.count ? pluriel(x.count, "présent") : "personne", x.open ? `${x.open} à pourvoir` : ""].filter(Boolean).join(", ");

/**
 * « Présents par heure » dit en une phrase : un lecteur d'écran lisait « 2 3 3 3 0 0 » sans les heures (appli Planning, tour 240).
 * Les heures qui se suivent avec le même effectif sont réunies.
 */
export function presenceTexte(slots: Slot[]): string {
  const runs: { from: number; to: number; text: string }[] = [];
  for (const x of slots) {
    const last = runs.at(-1),
      text = quoi(x);
    if (last && last.text === text && last.to === x.hour) last.to = x.hour + 1;
    else runs.push({ from: x.hour, to: x.hour + 1, text });
  }
  return runs.map((r) => `de ${r.from % 24} h à ${r.to % 24} h, ${r.text}`).join(" ; ");
}
