/**
 * Périodes où un salarié est protégé contre le licenciement (C02-241), d'après les absences posées au planning. Rappel affiché
 * avant de terminer un contrat, jamais un blocage : la lettre a pu partir avant. Lu le 27/12/2026 sur le Code du travail
 * numérique : L1226-9 (accident du travail, maladie professionnelle) ; L1225-4 et la fiche « Licenciement d'une salariée
 * enceinte ou en congé de maternité » ; L1225-4-4 (présence parentale) ; la fiche sur le jeune père (10 semaines après la naissance). Module pur.
 */
import { addDays } from "./planning";

const WORK_ACCIDENT: ReadonlySet<string> = new Set(["accident_travail", "maladie_pro"]);
/** Dix semaines. */
const AFTER_LEAVE_DAYS = 70;

const EXCEPT = "sauf faute grave ou contrat impossible à maintenir pour une raison sans lien";
/** Motifs qui rompent le contrat par un licenciement : seuls à afficher la protection. */
export const DISMISSALS: ReadonlySet<string> = new Set(["licenciement", "faute_grave", "faute_lourde"]);

const fr = (iso: string) => iso.split("-").reverse().join("/");

export function dismissalProtection(
  absences: readonly { date: string; kind: string; part: string }[],
  today: string,
): string | null {
  const on = new Map<string, Set<string>>();
  for (const a of absences) if (a.part === "journee") on.set(a.date, (on.get(a.date) ?? new Set<string>()).add(a.kind));
  const has = (d: string, kinds: ReadonlySet<string>) => [...(on.get(d) ?? [])].some((k) => kinds.has(k));
  if (has(today, WORK_ACCIDENT))
    return `Arrêt pour accident du travail ou maladie professionnelle aujourd'hui : licenciement interdit pendant l'arrêt, ${EXCEPT}.`;

  const last = (kind: string) =>
    [...on]
      .filter(([, kinds]) => kinds.has(kind))
      .map(([d]) => d)
      .sort()
      .filter((d) => d <= today)
      .at(-1);
  const maternity = new Set(["conge_maternite"]);
  if (has(today, maternity))
    return "Congé de maternité en cours : aucun licenciement ne peut être notifié pendant le congé.";
  const lastMaternity = last("conge_maternite");
  if (lastMaternity) {
    // Congés payés pris aussitôt après, repos de la semaine compris : la protection absolue dure, puis les dix semaines courent.
    const follows = new Set(["conge_paye", "repos_hebdo", "ferie"]);
    let end = lastMaternity;
    for (let d = addDays(end, 1); has(d, follows); d = addDays(d, 1)) if (on.get(d)!.has("conge_paye")) end = d;
    if (today <= end)
      return "Congés payés pris juste après le congé de maternité : aucun licenciement ne peut être notifié avant leur fin.";
    const until = addDays(end, AFTER_LEAVE_DAYS);
    if (today <= until) return `Retour de congé de maternité : protection jusqu'au ${fr(until)}, ${EXCEPT}.`;
  }
  const parental = last("presence_parentale");
  if (parental && today <= addDays(parental, AFTER_LEAVE_DAYS))
    return `Congé de présence parentale : protection jusqu'au ${fr(addDays(parental, AFTER_LEAVE_DAYS))} au moins, ${EXCEPT}.`;
  // Le congé de naissance commence à la naissance ; le congé de paternité peut venir des mois après, il ne dit rien de sa date.
  const birth = [...on]
    .filter(([d, kinds]) => kinds.has("conge_naissance") && d <= today && addDays(d, AFTER_LEAVE_DAYS) >= today)
    .map(([d]) => d)
    .sort()[0];
  return birth
    ? `Naissance récente : protection de 10 semaines, jusqu'au ${fr(addDays(birth, AFTER_LEAVE_DAYS))} environ, ${EXCEPT}.`
    : null;
}
