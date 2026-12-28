/** Échéances RH qui méritent une notification (C16-112), tirées de RH › À faire. Module pur. */
import { aLieu } from "@/lib/format/lieu";
import { addDays } from "@/lib/team/planning";
import { frShort, type WatchItem } from "@/lib/team/rh";

export interface RhDeadline {
  employeeId: string;
  /** Sujet, date et étape : un rappel par clé et par salarié. */
  key: string;
  text: string;
}

/** Une DPAE se dépose au plus tôt 8 jours avant l'embauche : la rappeler plus tôt ne servirait à rien. */
export const DPAE_DAYS = 8;

/**
 * Le texte s'affiche sur un téléphone verrouillé : titre de séjour, autorisation de travail et visite médicale n'y nomment
 * personne, le nom se lit dans ALTAIR.
 */
export function rhDeadlines(items: readonly WatchItem[], today: string): RhDeadline[] {
  return items.flatMap((i) =>
    (i.who ?? []).flatMap(({ id, name, since }): RhDeadline[] => {
      const topic = i.key.split("-")[0]!;
      const d = i.date ?? since ?? "";
      const out = (step: string, text: string) => [{ employeeId: id, key: `${topic}:${d}:${step}`, text }];
      switch (topic) {
        case "essai":
          return out(i.severity, `Période d'essai : ${name}, fin le ${frShort(d, today)}`);
        case "cdd":
          return out("fin", `Contrat : ${name}, fin le ${frShort(d, today)}`);
        case "dpae":
          if (d > addDays(today, DPAE_DAYS)) return [];
          return out(
            "faire",
            `DPAE à faire : ${name}, ${d >= today ? "embauche" : "embauché"} le ${frShort(d, today)}`,
          );
        case "accident":
          return out("declarer", "Un accident du travail ou de trajet est à déclarer sous 48 h");
        case "contrat_remis":
          return out(i.severity, `Contrat à remettre : ${name}, au plus tard le ${frShort(d, today)}`);
        case "titre_prefecture":
          return out(
            "verifier",
            `Un titre de séjour est à faire vérifier par la préfecture avant le ${frShort(d, today)}`,
          );
        case "sejour":
          return d < today
            ? out("expire", "Un titre de séjour est expiré")
            : out(i.severity, `Un titre de séjour expire le ${frShort(d, today)}`);
        case "autorisation":
          return out("attente", "Une autorisation de travail n'est pas encore reçue");
        case "visite_reprise":
          return i.severity === "rouge"
            ? out("retard", "Une visite médicale de reprise est en retard")
            : out("faire", "Une visite médicale de reprise est à demander");
        case "visites":
          return i.key === "visites-retard" ? out("retard", "Une visite médicale est en retard") : [];
        default:
          return [];
      }
    }),
  );
}

const LISTED = 6;
/** Lignes identiques réunies : trois visites en retard font une ligne « (3) ». */
function lines(list: readonly RhDeadline[]): string {
  const count = new Map<string, number>();
  for (const { text } of list) count.set(text, (count.get(text) ?? 0) + 1);
  const all = [...count].map(([t, n]) => (n > 1 ? `${t} (${n})` : t));
  const more = all.length - LISTED;
  return all.slice(0, LISTED).join(" · ") + (more > 0 ? ` · et ${more} autre${more > 1 ? "s" : ""}` : "");
}

/** Une échéance nouvelle fait le titre ; plusieurs sont comptées. Ce qui attendait déjà est redit à la suite. */
export function rhReminderText(
  fresh: readonly RhDeadline[],
  waiting: readonly RhDeadline[],
  place: string,
): { title: string; body: string } {
  const still = waiting.length ? `Toujours à faire : ${lines(waiting)}` : "";
  if (fresh.length === 1) return { title: fresh[0]!.text, body: still || "À voir dans RH › À faire." };
  return {
    title: `${fresh.length} échéances RH ${aLieu(place)}`,
    body: [lines(fresh), still].filter(Boolean).join(". "),
  };
}
