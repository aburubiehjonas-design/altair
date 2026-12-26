/**
 * AltairPDF, « Excel en PDF » : colonnes trop étroites (chantier 20, tour 20). À l'impression, un montant ou une date qui ne
 * tient pas devient « ### », et un texte est coupé par la cellule voisine : illisible, et sans recours dans un PDF.
 * Élargit seulement les colonnes concernées. Règle pure.
 */
import { strFromU8, strToU8 } from "fflate";
import { openZip } from "@/lib/files/unzip";
import { balises, contenuDe } from "@/lib/files/balises";
import { compteur, type Morceaux, parMorceaux, zipParMorceaux } from "@/lib/files/par-morceaux";
import { MAX_COLUMNS, MAX_UNZIPPED, attr, colTags, columnNumber, plain, premiers, relsOf } from "./sheet-fit";

/** Un texte plus long reste coupé : l'élargir écraserait toute la feuille. */
const LONGEST = 60;
const MAX_SHEETS = 1000;
/** Contenu d'une cellule au plus (Excel s'arrête à 32 767 signes) : au-delà, elle n'est pas lue. */
const MAX_CELL = 1_000_000;
/** Styles et textes partagés au plus ; Excel en accepte moins. */
const MAX_STYLES = 65_536;
const MAX_STRINGS = 4_000_000;

type Column = { from: number; to: number; attrs: string };

/** Longueur de la plus longue ligne d'un texte de cellule (`<t>` mis bout à bout). */
const textLength = (xml: string) =>
  xml.length > MAX_CELL
    ? LONGEST + 1
    : plain([...balises(xml, "t")].map((t) => t.contenu ?? "").join(""))
        .split("\n")
        .reduce((longest, l) => Math.max(longest, l.length), 0);

/** Par style de cellule : nombre mis en forme (montant, date) ; renvoi à la ligne. */
function stylesOf(xml: string): { formatted: boolean; wraps: boolean }[] {
  return premiers(balises(contenuDe(xml, "cellXfs") ?? "", "xf"), MAX_STYLES).map((x) => ({
    formatted: (attr(x.attributs, "numFmtId") ?? "0") !== "0",
    wraps: /\swrapText="(1|true)"/.test(x.contenu ?? ""),
  }));
}

/** Largeur voulue par colonne, en caractères. */
function* wanted(
  xml: string,
  strings: number[],
  styles: ReturnType<typeof stylesOf>,
  numberChars: number,
): Morceaux<Map<number, number>> {
  const fatigue = compteur();
  const need = new Map<number, number>();
  const ask = (col: number, chars: number) => need.set(col, Math.max(need.get(col) ?? 0, chars));
  for (const row of balises(xml, "row")) {
    if (fatigue(0)) yield;
    // Texte en attente : coupé seulement si la cellule juste à droite est remplie.
    let left = { col: 0, chars: 0 };
    for (const c of balises(row.contenu ?? "", "c")) {
      if (fatigue(c.fin - c.debut)) yield;
      if (c.contenu && c.contenu.length > MAX_CELL) continue;
      const value = contenuDe(c.contenu ?? "", "v");
      const type = attr(c.attributs, "t") ?? "n";
      if (value === null && type !== "inlineStr") continue;
      const col = columnNumber(attr(c.attributs, "r") ?? "");
      const style = styles[Number(attr(c.attributs, "s") ?? 0)];
      if (left.chars && col === left.col + 1) ask(left.col, left.chars);
      left = { col, chars: 0 };
      if (type === "n") {
        if (style?.formatted) ask(col, numberChars);
        continue;
      }
      const length =
        type === "s"
          ? (strings[Number(value)] ?? 0)
          : type === "inlineStr"
            ? textLength(c.contenu ?? "")
            : plain(value ?? "").length;
      if (!style?.wraps && length <= LONGEST) left.chars = Math.ceil(length * 1.15) + 2;
    }
  }
  return need;
}

/** Colonnes de la feuille réécrites avec les largeurs voulues ; null si toutes suffisent déjà. */
function widened(xml: string, need: Map<number, number>): string | null {
  const start = xml.search(/<cols\b/);
  const end = start < 0 ? -1 : xml.indexOf("</cols>", start);
  const known: Column[] = [];
  for (const t of colTags(end < 0 ? "" : xml.slice(start, end))) {
    // Recopié à chaque coupure : une vraie colonne tient en une centaine de signes.
    if (t.length > 1000) continue;
    const [from, to] = [Number(attr(t, "min")), Number(attr(t, "max"))];
    if (from >= 1 && to >= from) known.push({ from, to, attrs: t.replace(/\/$/, "") });
  }
  // Colonne par colonne, son premier réglage : chacune n'est vue qu'une fois, même si les réglages se chevauchent.
  const owner = new Map<number, Column>();
  let done = 0;
  for (const c of known.sort((x, y) => x.from - y.from)) {
    for (let col = Math.max(c.from, done + 1); col <= Math.min(c.to, MAX_COLUMNS); col++) owner.set(col, c);
    done = Math.max(done, c.to);
  }
  const usual = Number(attr(/<sheetFormatPr\b[^>]*/.exec(xml)?.[0] ?? "", "defaultColWidth") ?? 9.14);
  const out: { from: number; tag: string }[] = [];
  const tag = (from: number, to: number, attrs: string) =>
    out.push({ from, tag: `<col min="${from}" max="${to}"${attrs}/>` });
  const rest = (attrs: string) => attrs.replace(/\s(min|max)="[^"]*"/g, "");
  const wide = new Map<number, number>();
  for (const [col, chars] of need) {
    const own = owner.get(col);
    if (own && /\shidden="(1|true)"/.test(own.attrs)) continue;
    if (chars > Number((own && attr(own.attrs, "width")) ?? usual)) wide.set(col, chars);
  }
  if (!wide.size) return null;
  done = 0;
  for (const c of known) {
    let from = Math.max(c.from, done + 1);
    for (let col = from; col <= Math.min(c.to, MAX_COLUMNS); col++) {
      if (!wide.has(col)) continue;
      if (col > from) tag(from, col - 1, rest(c.attrs));
      from = col + 1;
    }
    if (from <= c.to) tag(from, c.to, rest(c.attrs));
    done = Math.max(done, c.to);
  }
  for (const [col, chars] of wide) {
    const kept = rest(owner.get(col)?.attrs ?? "").replace(/\s(width|customWidth|bestFit)="[^"]*"/g, "");
    tag(col, col, `${kept} width="${chars}" customWidth="1"`);
  }
  const cols = `<cols>${out
    .sort((a, b) => a.from - b.from)
    .map((o) => o.tag)
    .join("")}</cols>`;
  if (end >= 0) return xml.slice(0, start) + cols + xml.slice(end + "</cols>".length);
  const at = xml.search(/<sheetData[\s/>]/);
  return at < 0 ? null : xml.slice(0, at) + cols + xml.slice(at);
}

/** Classeur .xlsx aux colonnes élargies ; `numberChars` : place donnée aux montants et aux dates. Null si rien à changer. */
export const widenColumns = (book: Uint8Array, numberChars: number) => parMorceaux(widenedBook(book, numberChars));

function* widenedBook(book: Uint8Array, numberChars: number): Morceaux<Uint8Array | null> {
  let size = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = openZip(book, { filter: (f) => (size += f.originalSize) <= MAX_UNZIPPED });
  } catch {
    return null;
  }
  if (size > MAX_UNZIPPED || !files["xl/workbook.xml"]) return null;
  const read = (path: string) => (Object.hasOwn(files, path) ? strFromU8(files[path]!) : "");
  const strings: number[] = [];
  const fatigue = compteur();
  for (const s of balises(read("xl/sharedStrings.xml"), "si")) {
    if (fatigue(s.fin - s.debut)) yield;
    if (strings.push(textLength(s.contenu ?? "")) >= MAX_STRINGS) break;
  }
  const styles = stylesOf(read("xl/styles.xml"));
  const sheets = new Set(
    relsOf(files, "xl/workbook.xml")
      .filter((r) => r.type.endsWith("/worksheet"))
      .map((r) => r.path),
  );
  let changed = false;
  for (const path of [...sheets].slice(0, MAX_SHEETS)) {
    yield;
    const xml = read(path);
    const next = xml && widened(xml, yield* wanted(xml, strings, styles, numberChars));
    if (!next) continue;
    files[path] = strToU8(next);
    changed = true;
  }
  return changed ? yield* zipParMorceaux(files) : null;
}
