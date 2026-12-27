/**
 * Appli HACCP, tour 14 : l'écran de cuisine reste allumé toute la journée. « À faire maintenant » montrait encore à 15 h les
 * tâches de 9 h, et rien de ce qu'une autre tablette avait enregistré.
 */
export const MISE_A_JOUR_MS = 5 * 60_000;
/** Personne ne touche l'écran depuis ce délai : la mise à jour ne dérange pas une lecture en cours. */
export const CALME_MS = 60_000;

/**
 * Posé le temps d'une mise à jour automatique : le serveur ne prolonge alors pas le prénom choisi. Sans lui, la personne du
 * matin signerait les relevés jusqu'au soir. La session du compte n'est pas prolongée non plus : un ordinateur oublié sur
 * l'accueil resterait connecté.
 */
export const VEILLE_COOKIE = "altair_veille";

/** Écrans qui disent ce qui est à faire ou en cours. Les historiques et les réglages ne bougent pas sous les yeux. */
const ECRANS = new Set([
  // Accueil ouvert sur l'ordinateur du bureau (audit 360°, chantier 08, tour 33) : il ne se relisait qu'au retour sur l'onglet.
  "/",
  "/haccp",
  "/haccp/suivi",
  "/haccp/releves",
  "/haccp/nettoyage",
  "/haccp/checklists",
  "/haccp/refroidissement",
  "/haccp/temperatures-produit",
]);
export const ecranVivant = (path: string): boolean => ECRANS.has(path);

export type EtatEcran = {
  path: string;
  visible: boolean;
  enLigne: boolean;
  /** Une saisie est commencée, ou une fenêtre est ouverte. */
  occupe: boolean;
  dernierGeste: number;
  derniereMiseAJour: number;
  /** Page rouverte par « retour » : le navigateur la montre telle qu'il l'avait quittée, la tâche faite y est encore (C08-231). */
  gardee?: boolean;
  /** L'écran vient d'être rallumé : inutile d'attendre une minute sans geste. */
  retour?: boolean;
};

export function doitMettreAJour(e: EtatEcran, now: number): boolean {
  return (
    ecranVivant(e.path) &&
    e.visible &&
    e.enLigne &&
    !e.occupe &&
    (!!e.gardee || (now - e.derniereMiseAJour >= MISE_A_JOUR_MS && (!!e.retour || now - e.dernierGeste >= CALME_MS)))
  );
}

/** Un « retour » du navigateur vieux de plus de ce délai ne concerne plus la page qui s'ouvre. */
export const RETOUR_MS = 3_000;
export const rouverteParRetour = (dernierRetour: number, now: number): boolean => now - dernierRetour < RETOUR_MS;
