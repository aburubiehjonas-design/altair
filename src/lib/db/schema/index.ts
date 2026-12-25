/**
 * Schéma de la base ALTAIR, un fichier par domaine (audit de propreté du 20/12/2026, PR-02). Les fichiers s'importent
 * dans un seul sens : colonnes → commun → socle → abonnement → achats → rh → finance → haccp → clients → outils. Une nouvelle table va dans le fichier de son
 * domaine ; si elle référence un domaine plus loin dans cet ordre, elle va dans le fichier de ce domaine.
 */
export * from "./commun";
export * from "./socle";
export * from "./abonnement";
export * from "./achats";
export * from "./rh";
export * from "./finance";
export * from "./haccp";
export * from "./clients";
export * from "./outils";
