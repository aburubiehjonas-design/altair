/**
 * Envoi de Mes fichiers et de Mes photos gardé hors de l'écran (appli MARKETING, tours 43 et 46) : toucher un autre onglet pendant l'envoi faisait
 * perdre le résultat, et une coupure passait inaperçue. L'écran retrouve l'avancement, le résultat et les fichiers qui
 * restent à envoyer, par établissement (clé « photos:… » pour les photos), tant que l'appli reste ouverte.
 */
export type EtatFichiers = {
  /** Avancement affiché ; null : aucun envoi en cours. */
  step: string | null;
  done: string | null;
  error: string | null;
  /** Fichiers non partis après une coupure. */
  left: File[];
};

const REPOS: EtatFichiers = { step: null, done: null, error: null, left: [] };
const etats = new Map<string, EtatFichiers>();
const ecoutes = new Set<() => void>();

export const etatFichiers = (etablissement: string): EtatFichiers => etats.get(etablissement) ?? REPOS;
export const etatFichiersServeur = (): EtatFichiers => REPOS;

export function ecouterFichiers(f: () => void): () => void {
  ecoutes.add(f);
  return () => ecoutes.delete(f);
}

export function noterFichiers(etablissement: string, etat: Partial<EtatFichiers>): void {
  etats.set(etablissement, { ...REPOS, ...etat });
  for (const f of ecoutes) f();
}

/** L'écran se ferme : un résultat déjà lu ne revient pas, un envoi en cours ou à reprendre reste. */
export function quitterFichiers(etablissement: string): void {
  const e = etatFichiers(etablissement);
  if (e.step === null && !e.left.length) etats.delete(etablissement);
}
