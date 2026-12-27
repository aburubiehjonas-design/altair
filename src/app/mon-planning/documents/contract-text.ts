import { contractKindLabel } from "@/lib/team/hr";

type Contract = {
  kind: string;
  weeklyHours: string | null;
  timeMeasure?: string | null;
  startDate: string;
  endDate: string | null;
};
const fr = (d: string) => d.split("-").reverse().join("/");
const nameOf = (c: Contract) =>
  `${contractKindLabel(c.kind)}${c.timeMeasure === "jours" ? " au forfait en jours" : c.weeklyHours ? ` ${String(Number(c.weeklyHours)).replace(".", ",")} h` : ""}`;

/** Onglet Moi, sans contrat en cours : le salarié embauché lundi prochain lisait « Aucun contrat en cours. » (tour 60). */
export function noCurrentContractText(c: Contract | null, today: string): string {
  if (c && c.startDate > today) return `Votre contrat (${nameOf(c)}) commence le ${fr(c.startDate)}.`;
  if (c?.endDate && c.endDate < today) return `Votre dernier contrat (${nameOf(c)}) a pris fin le ${fr(c.endDate)}.`;
  return "Aucun contrat en cours.";
}

/**
 * « Mon contrat » sans document déposé : dit où en est le contrat de la fiche. Un contrat terminé (saison, extra, départ)
 * ou pas encore commencé s'affichait « Pas encore de contrat ».
 */
export function emptyContractText(
  c: Contract | null,
  today: string,
  /** Avenant qui prend la suite : `c.endDate` est alors la fin réelle du contrat, pas la veille de l'avenant (C02-189). */
  next: Contract | null = null,
): string {
  if (!c) return "Pas encore de contrat : votre responsable l'ajoute sur votre fiche.";
  const name = nameOf(c);
  const missing = "Le document signé n'est pas encore déposé : votre responsable l'ajoute sur votre fiche.";
  if (c.endDate && c.endDate < today)
    return `${name} du ${fr(c.startDate)} au ${fr(c.endDate)}, terminé. Le document signé n'est pas déposé : demandez-le à votre responsable.`;
  if (c.startDate > today)
    return `${name} à partir du ${fr(c.startDate)}${c.endDate ? `, jusqu'au ${fr(c.endDate)}` : ""}. ${missing}`;
  const change = next
    ? ` Un avenant prend effet le ${fr(next.startDate)}${nameOf(next) === name ? "" : ` : ${nameOf(next)}`}.`
    : "";
  return `${name} depuis le ${fr(c.startDate)}${c.endDate ? `, jusqu'au ${fr(c.endDate)}` : ""}.${change} ${missing}`;
}
