/**
 * Ce que le fournisseur lit sur une commande (audit 360° Achats, tour 3) : quantités en toutes lettres, et commentaire sans
 * les notes qu'ALTAIR écrit pour la personne qui relit le brouillon (« à relire », « prix inconnu, à saisir »).
 */
import { packName } from "@/lib/purchasing/count-units";
import type { DecimalInput } from "@/lib/finance/decimal";
import { unitCount } from "@/lib/format/quantite";

/** Note de relecture mise par ALTAIR sur un brouillon de commande récurrente. */
export const templateNote = (name: string) => `Commande récurrente « ${name} » (préparée par ALTAIR, à relire).`;

const INTERNAL = [
  /Commande récurrente « .*? » \(préparée par ALTAIR, à relire\)\./g,
  /Prix inconnu, à saisir avant l'envoi \((?:0 €|« à confirmer ») sur le bon sinon\) : .*?\.(?=\s|$)/g,
  /Non repris \(archivé\) : .*?\.(?=\s|$)/g,
];

/** Commentaire à transmettre : ce que la personne a écrit, sans les notes internes ; null s'il ne reste rien. */
export function supplierComment(comment: string | null | undefined): string | null {
  const text = INTERNAL.reduce((t, re) => t.replace(re, " "), comment ?? "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return text || null;
}

/** Note d'un reliquat, vraie pour lui seul. */
const BACKORDER = /Reliquat (?:de |d'|du |de l')\S.*? \(reste non livré le \d{2}\/\d{2}\/\d{4}\)\./g;

/**
 * Commentaire repris par « Commander à nouveau » : ce que la personne avait écrit. Les notes de l'ancien bon n'y sont plus vraies
 * (« prix inconnu », « Reliquat de BC-2026-0094 » lu par le fournisseur comme un reste dû), C03-314.
 */
export const reusableComment = (comment: string | null | undefined): string | null =>
  supplierComment((comment ?? "").replace(BACKORDER, " "));

/** Quantité d'une ligne : « 2 cartons de 6 bouteilles », sinon « 3 kg ». */
export function lineQuantityText(
  l: {
    packs: DecimalInput | null;
    packLabel: string | null;
    packSize: DecimalInput | null;
    quantity: DecimalInput;
  },
  unit: string,
): string {
  return l.packs && l.packSize
    ? `${unitCount(l.packs, packName(l.packLabel) ?? "colis")} de ${unitCount(l.packSize, unit)}`
    : unitCount(l.quantity, unit);
}
