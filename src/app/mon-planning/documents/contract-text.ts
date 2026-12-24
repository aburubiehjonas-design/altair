import { contractKindLabel } from "@/lib/team/hr";

type Contract = { kind: string; weeklyHours: string | null; startDate: string; endDate: string | null };
const fr = (d: string) => d.split("-").reverse().join("/");

/**
 * « Mon contrat » sans document déposé : dit où en est le contrat de la fiche. Un contrat terminé (saison, extra, départ)
 * ou pas encore commencé s'affichait « Pas encore de contrat ».
 */
export function emptyContractText(c: Contract | null, today: string): string {
  if (!c) return "Pas encore de contrat : votre responsable l'ajoute sur votre fiche.";
  const name = `${contractKindLabel(c.kind)}${c.weeklyHours ? ` ${String(Number(c.weeklyHours)).replace(".", ",")} h` : ""}`;
  const missing = "Le document signé n'est pas encore déposé : votre responsable l'ajoute sur votre fiche.";
  if (c.endDate && c.endDate < today)
    return `${name} du ${fr(c.startDate)} au ${fr(c.endDate)}, terminé. Le document signé n'est pas déposé : demandez-le à votre responsable.`;
  if (c.startDate > today)
    return `${name} à partir du ${fr(c.startDate)}${c.endDate ? `, jusqu'au ${fr(c.endDate)}` : ""}. ${missing}`;
  return `${name} depuis le ${fr(c.startDate)}${c.endDate ? `, jusqu'au ${fr(c.endDate)}` : ""}. ${missing}`;
}
