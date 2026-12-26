/**
 * ALTAÏR PDF : lecture des sorties des moteurs (qpdf, Poppler). Règles pures, testées sans moteur installé.
 */
import { PDF_MAX_PAGES } from "./limits";
import { valeurDe } from "@/lib/format/dictionnaire";
import { parMorceaux, type Morceaux } from "@/lib/files/par-morceaux";

export interface FontInfo {
  name: string;
  type: string;
  embedded: boolean;
  subset: boolean;
}

/** Sortie de `pdffonts` : une police par ligne après l'en-tête et la ligne de tirets. */
export function parsePdfFonts(out: string): FontInfo[] {
  const lines = out.split("\n");
  const dash = lines.findIndex((l) => /^-{5,}/.test(l));
  if (dash < 0) return [];
  const header = lines[dash - 1] ?? "";
  const embAt = header.indexOf("emb");
  const typeAt = header.indexOf("type");
  const encAt = header.indexOf("encoding");
  const fonts: FontInfo[] = [];
  for (const l of lines.slice(dash + 1)) {
    if (!l.trim() || embAt < 0) continue;
    const name = l.slice(0, typeAt).trim();
    const type = l.slice(typeAt, encAt).trim();
    const flags = l.slice(embAt).trim().split(/\s+/);
    fonts.push({
      name: name.replace(/^[A-Z]{6}\+/, ""),
      type,
      embedded: flags[0] === "yes",
      subset: flags[1] === "yes",
    });
  }
  return fonts;
}

/** Découpe la sortie de `pdftotext` (pages séparées par un saut de page \f) en `pages` textes. */
export function splitPages(text: string, pages: number): string[] {
  const parts = text.split("\f");
  const out = parts.slice(0, Math.max(pages, 0));
  while (out.length < pages) out.push("");
  return out;
}

/** Résultat de `qpdf --check` : code 0 saine, 3 avertissements (lisible), 2 erreurs (abîmée). */
export function parseCheckOutput(
  code: number,
  out: string,
): { state: "saine" | "avertissements" | "abimee"; messages: string[] } {
  const messages = out
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /warning|error|damaged|invalid|not found|recovered/i.test(l))
    .filter((l) => !/no syntax or stream encoding errors found|errors that qpdf cannot detect/i.test(l))
    .slice(0, 20);
  if (code === 0 && !messages.length) return { state: "saine", messages: [] };
  if (code === 2) return { state: "abimee", messages };
  return { state: messages.length || code === 3 ? "avertissements" : "saine", messages };
}

export interface ActiveContent {
  javascript: boolean;
  openAction: boolean;
  launch: boolean;
  embeddedFiles: boolean;
  xfa: boolean;
  richMedia: boolean;
  submitForm: boolean;
  signatures: number;
}

/**
 * Contenu actif repéré dans les objets du PDF (sortie JSON de qpdf, flux non décodés). Les clés sont cherchées comme
 * noms PDF (« "/JavaScript" »), ce qui fonctionne même quand les objets sont rangés dans des flux d'objets.
 */
export function scanActiveContent(objectsJson: string): ActiveContent {
  const has = (k: string) => objectsJson.includes(`"${k}"`);
  const sig = objectsJson.match(/"\/Type":\s*"\/Sig"/g)?.length ?? 0;
  return {
    javascript: has("/JavaScript") || has("/JS"),
    openAction: has("/OpenAction") || has("/AA"),
    launch: has("/Launch"),
    embeddedFiles: has("/EmbeddedFile") || has("/EmbeddedFiles"),
    xfa: has("/XFA"),
    richMedia: has("/RichMedia"),
    submitForm: has("/SubmitForm") || has("/ImportData"),
    signatures: sig,
  };
}

export const hasActiveContent = (a: ActiveContent) =>
  a.javascript || a.openAction || a.launch || a.embeddedFiles || a.xfa || a.richMedia || a.submitForm;

/** Tirets longs, courts ou moins typographique, posés par les claviers de téléphone, ramenés au tiret simple. */
export const plainDashes = (s: string) => s.replace(/[\u2010-\u2015\u2212]/g, "-");

/** Nombre d'un réglage (virgule ou point) ; vide : la valeur d'origine ; illisible ou hors limites : null. Règle pure. */
export function parseSetting(
  v: string | undefined,
  d: number,
  min: number,
  max: number,
  whole: boolean,
): number | null {
  const src = (v ?? "").trim().replace(",", ".");
  if (!src) return d;
  const n = /^\d+(\.\d+)?$/.test(src) ? Number(src) : NaN;
  return n >= min && n <= max && (!whole || Number.isInteger(n)) ? n : null;
}

/** Mots de liaison qu'on écrit naturellement autour des numéros (« les pages 1 à 3 et 5 »). */
const LINK_WORDS = new Set(["et", "page", "pages", "p", "p.", "de", "la", "les"]);

/**
 * Plages de pages saisies par l'utilisateur (« 1-3, 5, 8-fin ») en numéros 1..total, dans l'ordre donné. Aussi « 1 3 5 »,
 * « 4- » (jusqu'à la fin), « paires », « impaires », « toutes », « pages 1 à 3 et la dernière ». Rend une erreur lisible
 * si une page n'existe pas.
 */
export function parsePageRanges(input: string, total: number): { pages: number[] } | { error: string } {
  const src = plainDashes(input)
    .trim()
    .toLowerCase()
    .replace(/\bderni[eè]re\b/g, "fin")
    .replace(/\bpremi[eè]re\b/g, "1")
    .replace(/(\d|\bfin)\s+(?:jusqu['’])?(?:à|a|au)\s+(?:la\s+)?(?=\d|fin\b)/g, "$1-");
  if (!src) return { pages: Array.from({ length: total }, (_, i) => i + 1) };
  const pages: number[] = [];
  // Les espaces autour d'un tiret ne coupent pas une plage ; les autres séparent, comme une virgule.
  for (const raw of src.replace(/\s*-\s*/g, "-").split(/[,;\s]+/)) {
    if (!raw || LINK_WORDS.has(raw)) continue;
    if (/^tou(te)?s$/.test(raw)) {
      for (let p = 1; p <= total; p++) pages.push(p);
      continue;
    }
    const parity = /^(im)?paire?s?$/.exec(raw);
    if (parity) {
      for (let p = parity[1] ? 1 : 2; p <= total; p += 2) pages.push(p);
      continue;
    }
    const part = raw.replace(/^(\d+)-$/, "$1-fin");
    const m = part.match(/^(\d+|fin|z)(?:-(\d+|fin|z))?$/);
    if (!m)
      return {
        error: `« ${raw.length > 30 ? `${raw.slice(0, 30)}…` : raw} » n'est pas une page ou une plage (exemple : 1-3, 5, 8-fin).`,
      };
    const num = (v: string) => (v === "fin" || v === "z" ? total : Number(v));
    const a = num(m[1]!);
    const b = m[2] ? num(m[2]) : a;
    if (a < 1 || b < 1 || a > total || b > total)
      return { error: `Le document a ${total} page${total > 1 ? "s" : ""} : « ${raw} » n'existe pas.` };
    const step = a <= b ? 1 : -1;
    for (let p = a; step > 0 ? p <= b : p >= b; p += step) pages.push(p);
    // Répéter une plage multiplie les pages : même limite que pour un document reçu.
    if (pages.length > Math.max(PDF_MAX_PAGES, total))
      return { error: `Trop de pages demandées : ${PDF_MAX_PAGES} au plus en une fois.` };
  }
  if (!pages.length) return { error: "Aucune page choisie." };
  return { pages };
}

/** Une page dont les images couvrent au moins cette part est un scan (ticket compris), sauf si elle porte aussi un vrai texte. */
const SCAN_SHARE = 0.25;

/**
 * Pages qui ont leur propre texte (les autres sont à lire par OCR). Compter les lettres ne suffit pas : une page courte
 * (« Page 3 », un titre) n'est pas un scan, et un scan qui porte un tampon numérique ou un numéro de page en est un.
 * `chars` : caractères par page ; `shares` : part de la page couverte par des images. Règle pure.
 */
export function nativeTextPages(chars: number[], shares: number[]): number[] {
  return chars.flatMap((n, i) => {
    const share = shares[i] ?? 0;
    const own = n >= 100 || (n >= 20 ? share < SCAN_SHARE : n > 0 && share === 0);
    return own ? [i + 1] : [];
  });
}

/** Part de chaque page couverte par ses images, d'après `pdfimages -list` et les tailles de `pdfinfo` (points). Règle pure. */
export function imageShares(list: string, info: string, pages: number): number[] {
  const area = Array.from({ length: pages }, () => 0);
  for (const m of info.matchAll(/^Page\s+(\d+)\s+size:\s+([\d.]+)\s+x\s+([\d.]+)/gm))
    area[Number(m[1]) - 1] = (Number(m[2]) * Number(m[3])) / 5184;
  const covered = Array.from({ length: pages }, () => 0);
  for (const line of list.split("\n")) {
    const c = line.trim().split(/\s+/);
    if (!/^\d+$/.test(c[0] ?? "") || !["image", "stencil"].includes(c[2] ?? "")) continue;
    // Colonnes : page num type largeur hauteur couleur comp bits codage lissage objet id x-ppi y-ppi…
    const inline = c[10] === "[inline]";
    const [xppi, yppi] = [Number(c[inline ? 11 : 12]), Number(c[inline ? 12 : 13])];
    const i = Number(c[0]) - 1;
    if (i < pages && xppi > 0 && yppi > 0) covered[i]! += (Number(c[3]) / xppi) * (Number(c[4]) / yppi);
  }
  return covered.map((v, i) => (v ? Math.min(1, area[i] ? v / area[i]! : 1) : 0));
}

/** Mots d'un texte, normalisés (casse, accents, ponctuation) pour comparer deux textes. */
export function normalizedWords(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}€$£%.,-]+/u)
    .map((w) => {
      // Fin de mot retirée signe par signe : une expression relisait toute une ligne de points depuis chacun d'eux (C13-031).
      let fin = w.length;
      while (fin > 0 && ".,-".includes(w[fin - 1]!)) fin--;
      return w.slice(0, fin).replace(/^[.,-]+/, "");
    })
    .filter((w) => w.length > 0);
}

/** Signes comparés d'une traite, coupés à un espace : le découpage ne change aucun mot. */
const PER_STEP = 60_000;

function* pieces(text: string): Generator<string> {
  const space = /\s/g;
  for (let from = 0; from < text.length;) {
    space.lastIndex = from + PER_STEP;
    const to = space.exec(text)?.index ?? text.length;
    yield text.slice(from, to);
    from = to;
  }
}

/** Les mots de `normalizedWords`, donnés à `take` par petits paquets. */
function* eachWord(text: string, take: (word: string) => void): Morceaux<void> {
  for (const piece of pieces(text)) {
    for (const w of normalizedWords(piece)) take(w);
    yield;
  }
}

/** Vrai si le texte contient au moins un mot : la lecture s'arrête au premier trouvé. */
export function hasWords(text: string): boolean {
  for (const piece of pieces(text)) if (normalizedWords(piece).length) return true;
  return false;
}

/**
 * Part des mots de `before` retrouvés dans `after` (multiensemble), de 0 à 1. 1 si `before` est vide. Un mot collé à un
 * ajout voisin (« Total » suivi d'un numéro de page lu « TotalPage ») compte comme retrouvé : il est toujours là.
 */
function* wordRetentionParts(before: string, after: string): Morceaux<number> {
  const bag = new Map<string, number>();
  yield* eachWord(after, (w) => bag.set(w, (bag.get(w) ?? 0) + 1));
  let kept = 0;
  let total = 0;
  const lost: string[] = [];
  yield* eachWord(before, (w) => {
    total++;
    const n = bag.get(w) ?? 0;
    if (n > 0) {
      kept++;
      bag.set(w, n - 1);
    } else if (lost.length <= MOST_LOST) lost.push(w);
  });
  if (!total) return 1;
  if (lost.length && lost.length <= MOST_LOST) {
    const spare = [...bag].filter(([, n]) => n > 0).map(([w]) => w);
    for (const w of lost) {
      const i = w.length >= 4 ? spare.findIndex((s) => s.includes(w)) : -1;
      if (i < 0) continue;
      kept++;
      spare[i] = spare[i]!.replace(w, " ");
    }
  }
  return kept / total;
}
/** Au-delà, les mots absents ne sont plus cherchés un par un dans ceux qui restent. */
const MOST_LOST = 200;

/** Comparés par morceaux : les autres personnes sont servies pendant le contrôle d'un long document (C13-199). */
export const wordRetention = (before: string, after: string) => parMorceaux(wordRetentionParts(before, after));

const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";

/**
 * Montants (« 12,50 », « 1 234.00 », « 12,50 € ») présents dans un texte, tels qu'écrits, pour vérifier leur conservation.
 * Lus à reculons depuis leurs centimes : une page de chiffres sans centimes ne se relit pas à chaque chiffre (C13-057).
 */
export function amountsIn(text: string): string[] {
  const out: string[] = [];
  const steps = eachAmount(text, (a) => out.push(a));
  while (!steps.next().done);
  return out;
}

function* eachAmount(text: string, take: (amount: string) => void): Morceaux<void> {
  let end = 0;
  let read = 0;
  /** Début du groupe de 1 à 3 chiffres qui finit juste avant `at` ; `at` s'il n'y en a pas. */
  const group = (at: number) => {
    let from = at;
    while (at - from < 3 && from > end && isDigit(text[from - 1])) from--;
    return from;
  };
  for (const m of text.matchAll(/[.,]\d{2}(?!\d)/g)) {
    if (m.index - read > PER_STEP) {
      read = m.index;
      yield;
    }
    let from = group(m.index);
    if (from === m.index) continue;
    for (let size = m.index - from; size === 3 && from > end && /[  .]/.test(text[from - 1]!);) {
      const next = group(from - 1);
      if (next === from - 1) break;
      size = from - 1 - next;
      from = next;
    }
    end = m.index + 3;
    take(text.slice(from, end).replace(/[  ]/g, ""));
  }
}

/** Montants de `before` absents de `after` (multiensemble). */
export const missingAmounts = (before: string, after: string) => parMorceaux(missingAmountsParts(before, after));

function* missingAmountsParts(before: string, after: string): Morceaux<string[]> {
  const bag = new Map<string, number>();
  yield* eachAmount(after, (a) => bag.set(a, (bag.get(a) ?? 0) + 1));
  const missing: string[] = [];
  yield* eachAmount(before, (a) => {
    const n = bag.get(a) ?? 0;
    if (n > 0) bag.set(a, n - 1);
    else missing.push(a);
  });
  return missing;
}

/**
 * Un mot par ligne : « 3 » (quantité) suivi de « 150,00 » (prix) ne se lit plus « 3 150,00 » dans la comparaison des
 * montants, ni dans le PDF ni dans le classeur. Règle pure.
 */
export const oneWordPerLine = (text: string) => text.split(/\s+/).filter(Boolean).join("\n");

/**
 * Texte écrit par Poppler dans ses sorties HTML et XML, sans balises ni codes (« d&apos;Or » → « d'Or »). Une seule règle pour
 * tous les outils : l'apostrophe oubliée dans l'une d'elles laissait « O'Connor » lisible après « Caviarder ».
 */
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export const plainXml = (s: string) =>
  s
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
      e[0] === "#"
        ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
        : (valeurDe(ENTITIES, e) ?? m),
    );
