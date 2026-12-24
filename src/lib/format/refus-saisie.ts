/**
 * Messages de contrôle des formulaires en français (audit du 23/12, tour 41). Quand un schéma zod ne précise pas son
 * message, zod répond en anglais : « Too big: expected string to have <=120 characters » s'affichait tel quel à l'écran.
 * `installerRefusEnFrancais` règle zod une fois pour toutes au démarrage du serveur ; le message écrit dans un schéma
 * (« Date invalide ») garde la priorité. Aucun import de zod : le réglage est lu sur `globalThis`, commun à tous les fichiers du serveur.
 */
export type Refus = {
  code?: string;
  origin?: string;
  format?: string;
  input?: unknown;
  maximum?: number | bigint;
  minimum?: number | bigint;
  exact?: boolean;
};

const n = (v: number | bigint) => v.toLocaleString("fr-FR").replace(/[\u202f\u00a0]/g, "\u00a0");
const compte = (v: number | bigint, mot: string) => `${n(v)} ${mot}${v > 1 ? "s" : ""}`;
/** « 9 007 199 254 740 991 » (limite technique des entiers) n'aide personne. */
const lisible = (v: number | bigint) => v < 1e12 && v > -1e12;

const FORMATS: Record<string, string> = {
  email: "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).",
  url: "Adresse Internet mal écrite (ex. https://www.exemple.fr).",
  date: "Date incomplète : choisissez le jour, le mois et l'année.",
  datetime: "Date ou heure incomplète : choisissez le jour et l'heure.",
  time: "Heure incomplète : écrivez-la comme 14:30.",
};

const vide = (v: unknown) => v === undefined || v === null || v === "";

export function refusEnFrancais(r: Refus): string {
  const texte = r.origin === "string";
  const liste = r.origin === "array" || r.origin === "set";
  if (r.code === "too_big" && r.maximum !== undefined) {
    const max = r.maximum;
    if (texte) {
      const tape = typeof r.input === "string" ? ` (${n(r.input.length)} tapés)` : "";
      return `Texte trop long : ${compte(max, "caractère")} au plus${tape}.`;
    }
    if (liste) return `Trop d'éléments : ${n(max)} au plus.`;
    if (r.origin === "date") return "Date trop lointaine.";
    return lisible(max) ? `Nombre trop grand : ${n(max)} au plus.` : "Nombre trop grand.";
  }
  if (r.code === "too_small" && r.minimum !== undefined) {
    const min = r.minimum;
    if (texte)
      return vide(r.input)
        ? "Un champ obligatoire est vide."
        : `Texte trop court : ${compte(min, "caractère")} au moins.`;
    if (liste) return min > 1 ? `Choisissez au moins ${n(min)} éléments.` : "Choisissez au moins un élément.";
    if (r.origin === "date") return "Date trop ancienne.";
    return lisible(min) ? `Nombre trop petit : ${n(min)} au moins.` : "Nombre trop petit.";
  }
  if (vide(r.input) && r.code !== "custom") return "Un champ obligatoire est vide.";
  if (r.code === "invalid_format")
    return FORMATS[r.format ?? ""] ?? "Un champ n'est pas rempli comme attendu : vérifiez votre saisie.";
  if (r.code === "not_multiple_of") return "Nombre trop précis : enlevez des décimales.";
  return "Un choix n'est plus possible : rechargez la page, puis recommencez.";
}

type Reglage = { customError?: (r: Refus) => string };

export function installerRefusEnFrancais(): void {
  const g = globalThis as { __zod_globalConfig?: Reglage };
  (g.__zod_globalConfig ??= {}).customError = refusEnFrancais;
}
