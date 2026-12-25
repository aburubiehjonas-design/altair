/**
 * Règles pures des photos de produits en lot (v0.353), partagées par le serveur et le navigateur (aucun accès à la base).
 */
import { sansAccent } from "@/lib/format/sans-accent";

/** Mot-clé des photos posées par un lot : elles seules peuvent être remplacées par un nouveau lot sans le demander. */
export const PHOTO_LOT_TAG = "photo en lot";
/** Images envoyées par appel (sous la limite de 5 Mo d'une action serveur). */
export const PHOTO_LOT_BATCH_BYTES = 3_500_000;
export const PHOTO_LOT_MAX_FILES = 2000;
/** Poids maximal d'une photo de la photothèque ALTAIR (contrôlé par le navigateur, puis par le serveur). */
export const LIBRARY_PHOTO_MAX_BYTES = 2 * 1024 * 1024;
export const LIBRARY_PHOTO_TOO_HEAVY = "Image trop lourde : 2 Mo au maximum.";
const IMAGE_EXT = /\.(webp|jpe?g|png)$/i;

const STOP = new Set([
  "de",
  "du",
  "des",
  "la",
  "le",
  "les",
  "l",
  "d",
  "a",
  "au",
  "aux",
  "en",
  "et",
  "un",
  "une",
  "pour",
  "avec",
  "sans",
]);

/** Mot ramené au singulier (« carottes » → « carotte », « poireaux » → « poireau », « noix » reste « noix »). */
function singular(w: string) {
  if (w.length <= 3) return w;
  if (/(au|eu|ou)x$/.test(w)) return w.slice(0, -1);
  if (w.endsWith("s") && !/(ss|is|us|os)$/.test(w)) return w.slice(0, -1);
  return w;
}

/**
 * Quantité à ignorer (5kg, 500g, 75cl, 1, 2,5) ; une dimension (200x300, 20x20) reste un mot : elle distingue deux formats
 * du même article (v0.363).
 */
const QUANTITY = /^\d+(?:kg|g|mg|l|cl|ml|pc|pcs|u)?$/;

/** Mots d'un nom de produit ou de fichier : sans accents ni casse, au singulier, sans mots vides ni quantités (5kg, 500g, 1). */
export function nameWords(raw: string): string[] {
  const s = raw
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/[^a-z0-9]+/g, " ");
  return [
    ...new Set(
      s
        .split(" ")
        .filter((w) => w && !STOP.has(w) && !QUANTITY.test(w))
        .map(singular),
    ),
  ];
}

/** Nom du produit lu dans le chemin d'une image : « ALTAIR/fruits-et-legumes/carotte-jaune.webp » → « carotte jaune ». */
export function fileProductName(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? "";
  return base
    .replace(IMAGE_EXT, "")
    .replace(/[-_.]+/g, " ")
    .trim();
}

/** Image à prendre dans l'archive : une image, hors dossiers cachés et copies de macOS. */
export function isLotImage(path: string): boolean {
  return IMAGE_EXT.test(path) && !path.split(/[\\/]/).some((p) => p.startsWith(".") || p === "__MACOSX");
}

/** Poids maximal d'une photo (même limite que la médiathèque). */
export const PHOTO_LOT_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const OTHER_IMAGE_EXT = /\.(heic|heif|avif|gif|bmp|tiff?|svg)$/i;
/** Photo d'un format que le navigateur n'affiche pas partout (iPhone, dessin) : à signaler, jamais à passer sous silence. */
export const autreFormatDImage = (path: string) =>
  OTHER_IMAGE_EXT.test(path) && isLotImage(path.replace(OTHER_IMAGE_EXT, ".jpg"));
export const AUTRE_FORMAT = "format non pris en charge, enregistrez-la en JPEG, PNG ou WebP";
export type SetAside = { file: string; reason: string };

/**
 * Tri des fichiers d'un lot avant l'aperçu : les images à garder, et celles écartées avec leur raison, à montrer à la personne.
 * Les dossiers, les copies de macOS et les autres documents du ZIP ne sont pas des photos : ils ne sont pas signalés.
 */
export function sortLotFiles(files: readonly { path: string; size: number }[]): { keep: string[]; aside: SetAside[] } {
  const keep: string[] = [],
    aside: SetAside[] = [];
  for (const { path, size } of files) {
    if (!isLotImage(path)) {
      if (autreFormatDImage(path)) aside.push({ file: path, reason: AUTRE_FORMAT });
    } else if (size > PHOTO_LOT_MAX_IMAGE_BYTES)
      aside.push({
        file: path,
        reason: `trop lourde, ${(size / (1024 * 1024)).toFixed(1).replace(".", ",")} Mo pour 5 Mo au plus`,
      });
    else if (path.length > 300) aside.push({ file: path, reason: "nom de dossier et de fichier trop long" });
    else if (keep.length >= PHOTO_LOT_MAX_FILES)
      aside.push({ file: path, reason: `au-delà de ${PHOTO_LOT_MAX_FILES} images, déposez-la dans un second lot` });
    else keep.push(path);
  }
  return { keep, aside };
}

/** `photoSha` : empreinte SHA-256 de la photo actuelle du produit (pour ne jamais reposer la même image, v0.358). */
export type LotItem = { id: string; name: string; photo: "aucune" | "lot" | "restaurant"; photoSha?: string | null };
export type LotMatch =
  | { file: string; status: "place"; itemId: string; itemName: string; replaces: "aucune" | "lot" | "restaurant" }
  | { file: string; status: "photo_restaurant"; itemId: string; itemName: string }
  | { file: string; status: "aucun_produit" }
  | { file: string; status: "plusieurs"; candidates: string[] }
  | { file: string; status: "doublon"; itemName: string }
  | { file: string; status: "deja_en_place"; itemId: string; itemName: string };

/**
 * Rapproche chaque image d'un produit. Une image va sur le produit dont le nom contient tous ses mots, en préférant celui
 * qui a le moins de mots en plus (« carotte » → « Carotte » avant « Carotte jaune »). Une image et un produit ne servent
 * qu'une fois (une photo = un produit dans la médiathèque). Plusieurs produits aussi proches : rien n'est posé, la liste
 * est rendue pour que le restaurant choisisse lui-même.
 * Doublons jamais posés (v0.358, demande du porteur) : même nom ou même image (empreinte `hashes`) qu'une image précédente
 * du lot, ou image identique à la photo déjà sur le produit (« Déjà en place »).
 */
export function matchPhotoLot(
  files: readonly string[],
  items: readonly LotItem[],
  replaceOwn = false,
  hashes: Readonly<Record<string, string>> = {},
): LotMatch[] {
  const prods = items.map((it) => ({ ...it, words: new Set(nameWords(it.name)) })).filter((p) => p.words.size);
  type Cand = { fi: number; pi: number; extra: number; size: number };
  const cands: Cand[] = [];
  const fileWords = files.map((f) => nameWords(fileProductName(f)));
  fileWords.forEach((ws, fi) => {
    if (!ws.length) return;
    prods.forEach((p, pi) => {
      if (ws.every((w) => p.words.has(w))) cands.push({ fi, pi, extra: p.words.size - ws.length, size: ws.length });
    });
  });
  // Les rapprochements les plus sûrs d'abord : nom identique, puis le moins de mots en plus, puis l'image la plus précise.
  cands.sort((a, b) => a.extra - b.extra || b.size - a.size);
  const out = new Map<number, LotMatch>();
  const takenItem = new Set<number>();
  // Rangés par image : relire tous les rapprochements à chaque image arrêtait le serveur sur un gros lot (C13-096).
  const byFile = new Map<number, Cand[]>();
  for (const c of cands) {
    const own = byFile.get(c.fi);
    if (own) own.push(c);
    else byFile.set(c.fi, [c]);
  }
  const seenName = new Map<string, string>();
  const seenHash = new Map<string, string>();
  files.forEach((f, fi) => {
    const key = fileWords[fi]!.slice().sort().join(" ");
    const h = hashes[f];
    const first = (key ? seenName.get(key) : undefined) ?? (h ? seenHash.get(h) : undefined);
    if (first !== undefined) {
      out.set(fi, { file: f, status: "doublon", itemName: first });
      return;
    }
    if (key) seenName.set(key, f);
    if (h) seenHash.set(h, f);
  });
  for (const c of cands) {
    if (out.has(c.fi) || takenItem.has(c.pi)) continue;
    const peers = byFile.get(c.fi)!.filter((o) => o.extra === c.extra && !takenItem.has(o.pi));
    if (peers.length > 1) {
      out.set(c.fi, {
        file: files[c.fi]!,
        status: "plusieurs",
        candidates: peers
          .map((o) => prods[o.pi]!.name)
          .sort((a, b) => a.localeCompare(b, "fr"))
          .slice(0, 5),
      });
      continue;
    }
    const p = prods[c.pi]!;
    takenItem.add(c.pi);
    const h = hashes[files[c.fi]!];
    if (h && p.photoSha === h) {
      out.set(c.fi, { file: files[c.fi]!, status: "deja_en_place", itemId: p.id, itemName: p.name });
      continue;
    }
    out.set(
      c.fi,
      p.photo === "restaurant" && !replaceOwn
        ? { file: files[c.fi]!, status: "photo_restaurant", itemId: p.id, itemName: p.name }
        : { file: files[c.fi]!, status: "place", itemId: p.id, itemName: p.name, replaces: p.photo },
    );
  }
  return files.map((f, fi) => out.get(fi) ?? { file: f, status: "aucun_produit" as const });
}

/** Range les images par envois qui tiennent sous `PHOTO_LOT_BATCH_BYTES`, dans l'ordre reçu. */
export function photoBatches<T extends { bytes: Uint8Array }>(images: readonly T[]): T[][] {
  const batches: T[][] = [];
  let size = 0;
  for (const image of images) {
    const last = batches.at(-1);
    if (!last || size + image.bytes.length > PHOTO_LOT_BATCH_BYTES) {
      batches.push([image]);
      size = 0;
    } else last.push(image);
    size += image.bytes.length;
  }
  return batches;
}

/** Recherche dans la photothèque : chaque mot tapé se trouve dans le nom ou un autre nom, sans accents ni casse. */
export function photoMatchesSearch(photo: { name: string; aliases: readonly string[] }, search: string): boolean {
  const text = sansAccent([photo.name, ...photo.aliases].join(" "));
  return sansAccent(search)
    .split(/\s+/)
    .every((w) => text.includes(w));
}
