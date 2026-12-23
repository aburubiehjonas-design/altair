// Fichier à part (v0.911) : le menu du navigateur n'a besoin que de cette table ; importée depuis `navigation.ts`, elle amenait
// aussi la description des packs et les tableaux de bord dans chaque page.
/** Pages hors menu rattachées à une entrée du menu (entrée active quand on y est, UX-006). */
export const MENU_ALSO: Record<string, readonly string[]> = {
  finance: ["/finance/masse-salariale", "/finance/commissions"],
  // Finance (v0.445-0.451) : Résultat, Budget et Clôtures hors menu, rangés sous Bénéfice.
  "mon-argent": [
    "/finance/comptable",
    "/finance/benefice",
    "/finance/resultat",
    "/finance/masse-salariale",
    "/finance/commissions",
    "/finance/budget",
    "/finance/previsions",
    "/finance/simulations",
    "/finance/abonnements",
    "/finance/clotures",
    "/finance/pre-bilan",
    "/finance/categories-pennylane",
    // C19-009 : la saisie des charges appartient à Finance (l'en-tête du téléphone disait « Accueil »).
    "/finance/charges",
  ],
  budget: ["/finance/previsions", "/finance/simulations", "/finance/abonnements"],
  clotures: ["/finance/pre-bilan", "/finance/categories-pennylane"],
  haccp: [],
  /** Sous-menu Google du module Marketing (v0.280) : le Référencement n'a plus d'entrée à lui. */
  reputation: ["/referencement"],
  /** Instagram (v0.449) : pages communes des réseaux sociaux (détail d'une publication). */
  instagram: ["/reseaux-sociaux"],
};
