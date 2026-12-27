/**
 * Mentions employeur imprimées sur les contrats et les DPAE (audit 360° C07-135) : « 0 » passait pour un représentant légal et
 * n'importe quel texte pour un numéro URSSAF. Règle pure. Seul un champ changé est contrôlé : une ancienne valeur, même
 * fausse, n'empêche jamais d'enregistrer le reste de la fiche. Le secteur de mobilité peut être une liste de départements.
 */
const NOMS = {
  representativeName: "Nom du représentant",
  representativeTitle: "Fonction du représentant",
  rcsCity: "Ville du RCS",
  urssaf: "URSSAF de rattachement",
  occupationalHealth: "Service de santé au travail",
  pensionFund: "Caisse de retraite",
  welfareFund: "Prévoyance",
  healthInsurer: "Mutuelle",
} as const;

type Mentions = { readonly [k: string]: unknown };

const texte = (m: Mentions, k: string) => (typeof m[k] === "string" ? m[k].trim() : "");

/** Phrase à afficher, ou null si tout ce qui a changé est plausible. */
export function mentionInvraisemblable(saisie: Mentions, enregistre: Mentions): string | null {
  const change = (k: string) => {
    const v = texte(saisie, k);
    return v && v !== texte(enregistre, k) ? v : null;
  };
  for (const [k, nom] of Object.entries(NOMS)) {
    const v = change(k);
    if (v && (v.match(/\p{L}/gu)?.length ?? 0) < 2) return `${nom} : écrivez un nom, pas un nombre ni un signe.`;
  }
  const numero = change("urssafNumber");
  if (numero && !/^\d[\d\s.-]*$/.test(numero)) return "Numéro de cotisant URSSAF : chiffres seulement.";
  return null;
}
