/** Copier une semaine du planning sur une autre (tour 237) : semaines proposées, et ce qui n'a pas été recopié. Module pur. */
import { addDays, DAY_LABELS, isoWeekNumber, mondayOf, shortDate } from "@/lib/team/planning";

/** Semaines proposées avant celle affichée : assez pour sauter une fermeture ou les vacances. */
const AVANT = 8;

const bornes = (monday: string) => `${shortDate(monday)} au ${shortDate(addDays(monday, 6))}`;

/**
 * La semaine précédente d'abord, puis les autres, et la même semaine un an plus tôt (364 jours : les mêmes jours de semaine).
 * Libellés courts : la liste d'un téléphone en montre une vingtaine de signes.
 */
export function semainesACopier(monday: string): { value: string; label: string }[] {
  const avant = Array.from({ length: AVANT }, (_, i) => addDays(monday, -7 * (i + 1)));
  const an = addDays(monday, -364);
  return [
    ...avant.map((m) => ({ value: m, label: `S${isoWeekNumber(m)}, ${bornes(m)}` })),
    { value: an, label: `Un an avant, ${shortDate(an)}` },
  ];
}

/** Semaine lue dans un formulaire, seulement si c'est l'une de celles proposées. */
export const semaineSource = (voulue: string, to: string): string => {
  const cible = mondayOf(to);
  return semainesACopier(cible).some((x) => x.value === voulue) ? voulue : addDays(cible, -7);
};

export const RAISONS = {
  deja: "Déjà au planning",
  occupe: "Un autre shift à ces heures",
  ailleurs: "Prévu dans un autre restaurant à ces heures",
  absence: "Absence posée",
  contrat: "Sans contrat ce jour-là",
  parti: "Parti",
  prete: "Salarié d'un autre restaurant",
  masque: "Masqué du planning",
} as const;
export type Ignore = { nom: string; date: string; raison: keyof typeof RAISONS };

/** Une ligne par raison : « Absence posée : Inès Nouvelle (jeudi 04/03) ». Avant, seulement un nombre. */
export function lignesIgnorees(ignores: readonly Ignore[]): string[] {
  return (Object.keys(RAISONS) as (keyof typeof RAISONS)[]).flatMap((raison) => {
    const parNom = new Map<string, Set<string>>();
    for (const x of ignores)
      if (x.raison === raison) parNom.set(x.nom, (parNom.get(x.nom) ?? new Set<string>()).add(x.date));
    if (!parNom.size) return [];
    const noms = [...parNom].map(([nom, dates]) => {
      const jours = [...dates].sort();
      const [d] = jours;
      return `${nom} (${jours.length === 1 ? `${jourDe(d!)} ${shortDate(d!)}` : `${jours.length} jours`})`;
    });
    const reste = noms.length - 6;
    return [
      `${RAISONS[raison]} : ${noms.slice(0, 6).join(", ")}${reste > 0 ? ` et ${reste} autre${reste > 1 ? "s" : ""}` : ""}`,
    ];
  });
}
const jourDe = (d: string) => DAY_LABELS[(new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7]!.toLowerCase();
