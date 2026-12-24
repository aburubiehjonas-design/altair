import type { Figure } from "@/lib/finance";

/** Raison d'un chiffre absent → le geste qui le complète. Règles étroites : aucun conseil vaut mieux qu'un conseil à côté. */
const GESTES: readonly [RegExp, string][] = [
  [/^aucune vente (importée|de caisse|reçue)|importez vos ventes/i, "Reliez votre caisse, ou importez son fichier."],
  [/^aucune heure de travail/i, "Publiez le planning ou validez les heures, et vérifiez le salaire dans le contrat."],
  [/^aucune perte déclarée/i, "C'est normal si rien n'a été jeté. Sinon, notez les pertes au fur et à mesure."],
  [/^aucune charge saisie/i, "Ajoutez cette charge, ou reliez Pennylane."],
  [/^(coefficient|taux) de charges patronales non renseigné/i, "Demandez ce taux à votre comptable."],
];

/** Pourquoi un chiffre est absent, et quoi faire (« Pourquoi ce chiffre manque ? » et volet d'aide de la page). */
export function pourquoiManque(figure: Pick<Figure, "warnings">): string {
  const raison = figure.warnings[0];
  if (!raison) return "ALTAIR n'a pas encore reçu toutes les informations de ce calcul.";
  const geste = GESTES.find(([re]) => re.test(raison))?.[1];
  return geste ? `${raison} ${geste}` : raison;
}
