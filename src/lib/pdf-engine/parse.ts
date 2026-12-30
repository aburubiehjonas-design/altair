/**
 * ALTAÏR PDF : lecture des sorties des moteurs (qpdf, Poppler). Règles pures, testées sans moteur installé.
 */
import { PDF_MAX_PAGES } from "./limits";
import type { Morceaux } from "@/lib/files/par-morceaux";
import { valeurDe } from "@/lib/format/dictionnaire";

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

/** Lignes lues d'une traite : quelques centièmes de seconde. */
const LINES_LENGTH = 4_000_000;

/** `scanActiveContent` d'une très longue description, en rendant la main au serveur : qpdf écrit une entrée par ligne. */
export function* scanByPieces(objectsJson: string): Morceaux<ActiveContent> {
  const all = scanActiveContent("");
  for (let from = 0; from < objectsJson.length;) {
    const stop = objectsJson.indexOf("\n", from + LINES_LENGTH);
    const end = stop < 0 ? objectsJson.length : stop;
    const { signatures, ...found } = scanActiveContent(objectsJson.slice(from, end));
    all.signatures += signatures;
    for (const k of Object.keys(found) as (keyof typeof found)[]) all[k] ||= found[k];
    from = end + 1;
    yield;
  }
  return all;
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
 * « 4- » (jusqu'à la fin), « paires », « impaires », « toutes », « pages 1 à 3 et la dernière », « p.5 », « 1..3 »,
 * « les 2 premières », « toutes sauf la 4 ». Rend une erreur lisible si une page n'existe pas.
 */
export function parsePageRanges(input: string, total: number): { pages: number[] } | { error: string } {
  const written = plainDashes(input).toLowerCase().replace(/\s+/g, " ").trim();
  // Une seule exception par saisie : « toutes sauf la 4 et la 6 », « 1-10 sauf 5 ».
  const [chosen, left, more] = written.split(/ ?\b(?:sauf|excepté|hormis)(?= |$)/);
  if (left !== undefined) {
    if (more !== undefined || !left.trim()) return { error: "Écrivez une seule exception (exemple : 1-10 sauf 5)." };
    const all = parsePageRanges(chosen!, total);
    const out = parsePageRanges(left, total);
    if ("error" in all) return all;
    if ("error" in out) return out;
    const gone = new Set(out.pages);
    const pages = all.pages.filter((p) => !gone.has(p));
    return pages.length ? { pages } : { error: "Aucune page choisie." };
  }
  const some = (n: string) => Math.min(Math.max(1, Number(n)), total);
  const src = written
    .replace(/(\d{1,6}) premi[eè]res\b/g, (_, n: string) => `1-${some(n)}`)
    .replace(/(\d{1,6}) derni[eè]res\b/g, (_, n: string) => `${total - some(n) + 1}-${total}`)
    .replace(/(^|[ ,;-])(?:pages?|p|n°)\.? ?(?=\d)/g, "$1")
    .replace(/(\d) ?(?:\.{2,3}|…) ?(?=\d|fin\b)/g, "$1-")
    .replace(/(\d)(?:ère|ere|er|re|ème|eme|e)(?![\p{L}\d])/gu, "$1")
    .replace(/\bderni[eè]re\b/g, "fin")
    .replace(/\bpremi[eè]re\b/g, "1")
    .replace(/(\d|\bfin) ?(?:jusqu['’])?(?:à|a|au) ?(?:la )?(?=\d|fin\b)/g, "$1-");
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

/** « page 3 », « pages 3, 5 et 9 », les douze premières au plus. Règle pure. */
export function pageList(pages: number[]): string {
  if (pages.length === 1) return `page ${pages[0]}`;
  const shown = pages.slice(0, 12);
  if (pages.length > shown.length) return `pages ${shown.join(", ")}…`;
  return `pages ${shown.slice(0, -1).join(", ")} et ${shown.at(-1)}`;
}

/** « page 3 », « pages 2, 5 à 8 et 11 » : toutes, les suites réunies (300 au plus). `pages` est rangé. Règle pure. */
export function pageRanges(pages: number[]): string {
  const runs: [number, number][] = [];
  for (const n of pages) {
    const last = runs.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else runs.push([n, n]);
  }
  const said = runs
    .slice(0, 300)
    .flatMap(([a, b]) => (a === b ? [`${a}`] : b === a + 1 ? [`${a}`, `${b}`] : [`${a} à ${b}`]));
  const end = runs.length > 300 ? "…" : "";
  if (said.length === 1) return `page${pages.length > 1 ? "s" : ""} ${said[0]}`;
  return end ? `pages ${said.join(", ")}${end}` : `pages ${said.slice(0, -1).join(", ")} et ${said.at(-1)}`;
}

/** Part de signes sans lettre connue à partir de laquelle le texte d'une page ne se lit plus. */
const GARBLED_SHARE = 0.05;
/** Signes sans lettre à partir desquels un passage de la page ne se lit pas ; un ou deux sont des puces ou des tirets. */
const FEW = 8;
/** Signes de commande, signe de remplacement, et suites de signes « privés » (un seul est une puce ou un pictogramme). */
const NO_LETTER = /[\u0000-\u0008\u000e-\u001f\u0080-\u009f\ufffd]|[\ue000-\uf8ff]{3,}/g;

/**
 * La page montre des mots, mais sa police ne dit pas quelles lettres elle dessine : le texte tiré du fichier n'est qu'une
 * suite de signes sans sens (« 3WCPF » pour « Quand », espaces comprises). Seule l'image se lit. `some` :
 * quelques passages seulement (un titre, un encadré). Règle pure.
 */
export function garble(text: string): "all" | "some" | null {
  const all = text.replace(/\s+/g, "").length;
  if (all < 20) return null;
  let odd = 0;
  let inWords = 0;
  for (const [word] of text.matchAll(/\S+/g)) {
    let here = 0;
    for (const m of word.matchAll(NO_LETTER)) here += m[0].length;
    odd += here;
    // Un signe seul est celui d'une formule ou d'une case à cocher.
    if (word.length > 3) inWords += here;
  }
  return odd > GARBLED_SHARE * all ? "all" : inWords >= FEW ? "some" : null;
}

/** Une page dont les images couvrent au moins cette part est un scan (ticket compris), sauf si elle porte aussi un vrai texte. */
export const SCAN_SHARE = 0.25;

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
    .replace(/\u00ad/g, "-")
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

/**
 * Signe « effacer » (U+007F), affiché comme une petite case vide : une suite est une ligne de points de conduite dont la police
 * n'a pas donné le nom, un signe seul ne dit rien. Le tiret « conditionnel » que le PDF montre disparaîtrait dans Word (« pseudo-
 * scientifique », « -12,50 ») : c'est un tiret. « ﬁ » d'un seul signe devient « fi », sinon le mot ne se retrouve pas. Règle pure.
 */
export const dotted = (text: string) =>
  text
    .replace(/\u007f+/g, (run) => (run.length < 3 ? " ".repeat(run.length) : ".".repeat(run.length)))
    .replace(/\u00ad/g, "-")
    .replace(/[\ufb00-\ufb06]/g, (c) => c.normalize("NFKC"));

/** Puces et flèches des polices Symbol et Wingdings, que seule leur police sait dessiner. */
const MARKS: Record<string, string> = {
  "\uf0b7": "•",
  "\uf0a7": "▪",
  "\uf06e": "■",
  "\uf06f": "□",
  "\uf0a8": "□",
  "\uf06c": "●",
  "\uf075": "◆",
  "\uf076": "❖",
  "\uf0b4": "×",
  "\uf0d2": "®",
  "\uf0d3": "©",
  "\uf0d8": "➢",
  "\uf0e0": "→",
  "\uf0e8": "➔",
  "\uf0fc": "✓",
  "\uf0fe": "☑",
};

/** Texte qui part sans ses polices (texte brut, Excel) : puces lisibles, signes de commande retirés. Règle pure. */
export const bareText = (text: string) =>
  dotted(text)
    .replace(/[\uf06c-\uf0fe]/g, (c) => MARKS[c] ?? c)
    .replace(/[\u0000-\u0008\u000b\u000e-\u001f\u0080-\u009f]/g, "");

/** Limite de la norme PDF, en octets : au-delà, les lecteurs coupent le mot de passe. */
const PASSWORD_BYTES = 127;

/**
 * Nouveau mot de passe d'un PDF. Certains lecteurs, Acrobat compris, réécrivent des signes avant de l'essayer (« m² » devient
 * « m2 »), d'autres non : un tel mot de passe serait refusé à qui le tape juste. L'accent écrit à part est réuni à sa lettre,
 * les signes qui ne survivent pas à cette réécriture sont refusés. Règle pure.
 */
export function newPassword(typed: string): { password: string; refused: string | null } {
  const password = typed.normalize("NFC");
  if (password.length < 8) return { password, refused: "8 caractères au moins." };
  if (/[\r\n]/.test(password)) return { password, refused: "retours à la ligne interdits." };
  if (new TextEncoder().encode(password).length > PASSWORD_BYTES)
    return { password, refused: `${PASSWORD_BYTES} caractères au plus, un accent comptant double.` };
  const odd = [...password].find((c) => c.normalize("NFKC") !== c || /[\p{C}\p{Extended_Pictographic}]/u.test(c));
  if (!odd) return { password, refused: null };
  const named = /[\p{C}\p{Z}]/u.test(odd) ? "un espace ou un signe invisible" : `« ${odd} »`;
  return { password, refused: `${named} n'est pas compris de la même façon par tous les lecteurs de PDF. Retirez-le.` };
}
