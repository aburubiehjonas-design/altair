/**
 * Mes fichiers (Marketing, v0.523) : règles pures du rangement des menus, affiches et visuels d'événement finis.
 * Rien n'est modifiable dans ALTAIR (ce n'est pas un logiciel de création) : on dépose, on retrouve, on réimprime.
 */
export const FILE_KINDS = [
  { code: "menu", label: "Menus", one: "Menu" },
  { code: "affiche", label: "Affiches", one: "Affiche" },
  { code: "evenement", label: "Événements", one: "Événement" },
  { code: "autre", label: "Autres", one: "Autre" },
] as const;
export type FileKind = (typeof FILE_KINDS)[number]["code"];
export const isFileKind = (v: unknown): v is FileKind => typeof v === "string" && FILE_KINDS.some((k) => k.code === v);
export const kindLabel = (k: string) => FILE_KINDS.find((x) => x.code === k)?.one ?? "Autre";

/** Formats acceptés : PDF (impression) et images. */
export const FILE_ACCEPT = "application/pdf,.pdf,image/jpeg,image/png,image/webp";
/** 25 Mo par fichier : un PDF d'imprimeur tient dedans. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
/** Envoi en morceaux : chaque morceau reste sous la limite d'une action serveur (5 Mo) et du proxy du site (6 Mo). */
export const CHUNK_BYTES = 3 * 1024 * 1024;
export const chunkCount = (size: number) => Math.max(1, Math.ceil(size / CHUNK_BYTES));
/** « 6,8 Mo », « 340 Ko » (calcul en entiers, sans flottant pour l'arrondi affiché). */
export function frSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  const tenths = Math.round((bytes * 10) / (1024 * 1024));
  return `${Math.floor(tenths / 10)}${tenths % 10 ? `,${tenths % 10}` : ""} Mo`;
}

/** Titre proposé d'après le nom du fichier : « carte-ete_2026.pdf » → « carte ete 2026 ». */
export function titleFromFileName(name: string): string {
  const t = name
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cutText(t || "Fichier", 120);
}

/** Coupe sans casser un émoji en deux (il deviendrait « � »). */
const cutText = (s: string, max: number) => s.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");

/** Nom de fichier gardé (160 caractères au plus) : l'extension reste, sinon le téléphone ne sait plus ouvrir le fichier. */
export function keptFileName(name: string, max = 160): string {
  if (name.length <= max) return name;
  const ext = /\.[a-z0-9]{2,5}$/i.exec(name)?.[0] ?? "";
  return cutText(name.slice(0, name.length - ext.length), max - ext.length) + ext;
}

/** Type deviné d'après le nom (« menu », « carte » → menu ; « affiche » → affiche…), sinon le type choisi. */
export function guessKind(name: string, fallback: FileKind): FileKind {
  const n = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    // « soleil_menu_ete.pdf » : le tiret bas collait les mots, le menu partait dans « Autres ».
    .replace(/_/g, " ")
    .toLowerCase();
  if (/\b(menu|carte|formule|ardoise)/.test(n)) return "menu";
  if (/\b(affiche|poster|flyer)/.test(n)) return "affiche";
  if (/\b(evenement|soiree|match|brunch|noel|reveillon|saint.valentin|karaoke|concert)/.test(n)) return "evenement";
  return fallback;
}

/** Recherche sans accents ni majuscules dans le titre et le nom du fichier. */
export const searchKey = (s: string) =>
  s.replace(/œ/gi, "oe").replace(/æ/gi, "ae").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** Tous les mots cherchés, dans n'importe quel ordre : « menu noel » ne trouvait pas « Menu de Noël ». */
export function matchesSearch(text: string, query: string): boolean {
  const key = searchKey(text);
  return searchKey(query)
    .split(/\s+/)
    .every((w) => key.includes(w));
}

/** Morceaux effacés du serveur (ALTAIR redémarré, dépôt de plus d'une heure) : l'écran renvoie le fichier de lui-même. */
export const ENVOI_EXPIRE = "Envoi expiré ou interrompu : redéposez le fichier.";
