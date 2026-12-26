/**
 * AltairPDF, « Excel en PDF » : une feuille plus large que la page était coupée en bandes de colonnes, dispersées sur des
 * pages différentes (chantier 20, tour 12). Règles pures.
 *
 * Une feuille dont l'auteur a réglé l'impression (échelle, paysage, zone, sauts de page) garde ses réglages.
 */
import { strFromU8, strToU8 } from "fflate";
import { openZip } from "@/lib/files/unzip";
import { balises, balisesSeules, contenuDe } from "@/lib/files/balises";
import { compteur, type Morceaux, parMorceaux, zipParMorceaux } from "@/lib/files/par-morceaux";

/** Largeur utile d'une page A4, en points, avec les marges d'Excel. */
const PORTRAIT = 495;
const LANDSCAPE = 740;
/** En dessous de cette échelle, le texte ne se lit plus : la feuille prend alors deux pages de large, ou plus. */
const SMALLEST = 0.5;
/** Classeur décompressé en mémoire : au-delà, il est converti tel quel. */
export const MAX_UNZIPPED = 200 * 1024 * 1024;

export const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
/** Première balise `name` : sa place et ses attributs. Une seule lecture, même si elle n'est jamais fermée (C13-057). */
function firstTag(xml: string, name: string): { start: number; end: number; attrs: string; closed: boolean } | null {
  const start = new RegExp(`<${name}\\b`).exec(xml)?.index ?? -1;
  const end = start < 0 ? -1 : xml.indexOf(">", start);
  if (end < 0) return null;
  const attrs = xml.slice(start + name.length + 1, end);
  return { start, end: end + 1, attrs, closed: attrs.endsWith("/") };
}
const attrsOf = (xml: string, name: string) => firstTag(xml, name)?.attrs ?? "";
export const plain = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
const escaped = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** « AB12 » → 28. */
export function columnNumber(ref: string): number {
  let n = 0;
  for (const c of /^[A-Z]{1,3}/.exec(ref)?.[0] ?? "") n = n * 26 + c.charCodeAt(0) - 64;
  return n;
}

/** Colonnes au plus dans une feuille Excel. */
export const MAX_COLUMNS = 16_384;

/** Les `max` premiers, sans lire la suite : un vrai classeur n'en a pas davantage. */
export function premiers<T>(items: Iterable<T>, max: number): T[] {
  const out: T[] = [];
  if (max > 0)
    for (const x of items) {
      out.push(x);
      if (out.length >= max) break;
    }
  return out;
}
/** Réglages de colonnes d'une feuille. */
export const colTags = (xml: string) => premiers(balisesSeules(xml, "col"), MAX_COLUMNS);

/** Largeur en points des colonnes 1 à `last`, colonnes masquées exclues ; les colonnes ne sont lues qu'une fois. */
function widths(xml: string): (last: number) => number {
  const usual = Number(attr(attrsOf(xml, "sheetFormatPr"), "defaultColWidth") ?? 9.14);
  const points = (chars: number) => chars * 5.25;
  const cols: { from: number; to: number; more: number }[] = [];
  for (const tag of colTags(xml)) {
    const [from, to] = [Number(attr(tag, "min")), Number(attr(tag, "max"))];
    if (!(from >= 1) || !(to >= from)) continue;
    const hidden = /\shidden="(1|true)"/.test(tag);
    cols.push({ from, to, more: (hidden ? 0 : points(Number(attr(tag, "width") ?? usual))) - points(usual) });
  }
  return (last) =>
    cols.reduce((w, c) => w + Math.max(0, Math.min(last, c.to) - c.from + 1) * c.more, last * points(usual));
}
export const sheetWidth = (xml: string, last: number): number => widths(xml)(last);

/** L'auteur a déjà choisi comment cette feuille s'imprime. */
export function hasPrintSetup(xml: string): boolean {
  const setup = attrsOf(xml, "pageSetup");
  const scale = attr(setup, "scale");
  return (
    /^(1|true)$/.test(attr(attrsOf(xml, "pageSetUpPr"), "fitToPage") ?? "") ||
    /<colBreaks[\s>]/.test(xml) ||
    attr(setup, "orientation") === "landscape" ||
    (scale !== undefined && scale !== "100")
  );
}

/** Réglage d'impression d'une feuille trop large ; null si elle tient déjà sur la page. */
export function fitFor(width: number): { landscape: boolean; across: number } | null {
  if (width <= PORTRAIT) return null;
  if (width <= PORTRAIT * 1.2) return { landscape: false, across: 1 };
  return { landscape: true, across: Math.max(1, Math.ceil((width * SMALLEST) / LANDSCAPE)) };
}

/** Remplace la balise `name`, ou l'insère à sa place dans l'ordre imposé par le format. */
function withPageSetup(xml: string, tag: string): string {
  const old = firstTag(xml, "pageSetup");
  const shut = "</pageSetup>";
  const end = !old || old.closed ? old?.end : xml.startsWith(shut, old.end) ? old.end + shut.length : undefined;
  const bare = old && end ? xml.slice(0, old.start) + xml.slice(end) : xml;
  const after =
    /<(headerFooter|rowBreaks|colBreaks|customProperties|cellWatches|ignoredErrors|smartTags|drawing|legacyDrawing|legacyDrawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)[\s/>]|<\/worksheet>/;
  // Un `extLst` peut aussi se trouver dans une mise en forme, avant : on ne cherche qu'après les cellules et les marges.
  const from = Math.max(0, bare.lastIndexOf("</sheetData>"), bare.lastIndexOf("<pageMargins"));
  const at = bare.slice(from).search(after);
  return at < 0 ? xml : bare.slice(0, from + at) + tag + bare.slice(from + at);
}

function withFitToPage(xml: string): string {
  const put = (t: { start: number; end: number }, tag: string) => xml.slice(0, t.start) + tag + xml.slice(t.end);
  const fit = '<pageSetUpPr fitToPage="1"/>';
  const known = firstTag(xml, "pageSetUpPr");
  if (known) return known.closed ? put(known, fit) : xml;
  const props = firstTag(xml, "sheetPr");
  if (props?.closed) return put(props, `<sheetPr${props.attrs.slice(0, -1)}>${fit}</sheetPr>`);
  if (props) return xml.replace("</sheetPr>", `${fit}</sheetPr>`);
  const root = firstTag(xml, "worksheet");
  return root ? `${xml.slice(0, root.end)}<sheetPr>${fit}</sheetPr>${xml.slice(root.end)}` : xml;
}

const FILLED = /^<(?:v|f|is)[\s>/]/;
/** Dernière colonne occupée par une cellule remplie. */
function* lastFilled(xml: string): Morceaux<number> {
  let last = 0;
  const fatigue = compteur();
  for (const c of balises(xml, "c")) {
    if (fatigue(c.fin - c.debut)) yield;
    if (c.contenu !== null && FILLED.test(c.contenu))
      last = Math.max(last, columnNumber(/\sr="([A-Z]{1,3})\d/.exec(c.attributs)?.[1] ?? ""));
  }
  return Math.min(last, MAX_COLUMNS);
}

/** Bord droit de chaque dessin : après `columns` colonnes, plus `more` points. */
function* drawingEdges(xml: string): Morceaux<{ columns: number; more: number }[]> {
  const fatigue = compteur();
  const points = (emu: string | null | undefined) => Number(/^-?\d+/.exec(emu ?? "")?.[0] ?? 0) / 12700;
  const far = new Map<number, number>();
  for (const kind of ["one", "two"])
    for (const { contenu } of balises(xml, `${kind}CellAnchor`, true)) {
      if (fatigue(contenu?.length ?? 0)) yield;
      if (contenu === null) continue;
      const corner = contenuDe(contenu, kind === "one" ? "from" : "to", true) ?? "";
      let more = points(contenuDe(corner, "colOff", true));
      if (kind === "one")
        for (const e of balises(contenu, "ext", true)) {
          const cx = attr(e.attributs, "cx");
          if (cx === undefined) continue;
          more += points(cx);
          break;
        }
      const columns = Math.min(Number(/^\d{1,5}/.exec(contenuDe(corner, "col", true) ?? "")?.[0] ?? 0), MAX_COLUMNS);
      far.set(columns, Math.max(far.get(columns) ?? 0, more));
    }
  return [...far].map(([columns, more]) => ({ columns, more }));
}

/** Lignes figées, ou première ligne d'une feuille filtrée : ce sont ses titres. */
function* headRows(xml: string): Morceaux<number> {
  const pane = attrsOf(xml, "pane");
  const frozen = /state="frozen/.test(pane) ? Number(attr(pane, "ySplit") ?? 0) : 0;
  if (frozen >= 1 && frozen <= 10) return Math.floor(frozen);
  if (/^\$?[A-Z]+\$?1(:|$)/.test(attr(attrsOf(xml, "autoFilter"), "ref") ?? "")) return 1;
  // Première ligne tout en texte, présentée autrement que la deuxième : des titres de colonnes.
  const top: Record<string, string[]> = {};
  const fatigue = compteur();
  for (const row of balises(xml, "row")) {
    if (fatigue(0)) yield;
    const n = Number(attr(row.attributs, "r"));
    if (n > 2) break;
    if (n && row.contenu !== null)
      top[n] ??= premiers(balises(row.contenu, "c"), MAX_COLUMNS)
        .filter((c) => FILLED.test(c.contenu ?? ""))
        .map((c) => c.attributs);
  }
  const [first, second] = [top[1] ?? [], top[2] ?? []];
  const words = first.length >= 3 && second.length >= 3 && first.every((t) => /\st="(s|inlineStr)"/.test(t));
  return words && first.every((t, i) => !second[i] || attr(t, "s") !== attr(second[i], "s")) ? 1 : 0;
}

/** Feuilles et liens au plus : un vrai classeur en a quelques dizaines. */
const MAX_PARTS = 1000;
/** Noms donnés à des cellules, au plus : ils accompagnent les feuilles. */
const MAX_NAMES = 100_000;

export const relsOf = (files: Record<string, Uint8Array>, part: string) => {
  const cut = part.lastIndexOf("/");
  const rels = files[`${part.slice(0, cut)}/_rels/${part.slice(cut + 1)}.rels`];
  return premiers(balisesSeules(rels ? strFromU8(rels) : "", "Relationship"), MAX_PARTS).map((t) => {
    const target = attr(t, "Target") ?? "";
    const path = target.startsWith("/") ? target.slice(1) : `${part.slice(0, cut)}/${target}`;
    const steps: string[] = [];
    for (const s of path.split("/"))
      if (s === "..") steps.pop();
      else if (s !== ".") steps.push(s);
    return { id: attr(t, "Id"), type: attr(t, "Type") ?? "", path: steps.join("/") };
  });
};

/**
 * Classeur .xlsx dont les feuilles trop larges tiennent dans la page, titres répétés en haut de chaque page. `titled` : la
 * première ligne est un titre (CSV). Rend null s'il n'y a rien à changer.
 */
export const fitSheets = (book: Uint8Array, titled = false) => parMorceaux(fitted(book, titled));

function* fitted(book: Uint8Array, titled: boolean): Morceaux<{ bytes: Uint8Array; fitted: number } | null> {
  let size = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = openZip(book, { filter: (f) => (size += f.originalSize) <= MAX_UNZIPPED });
  } catch {
    return null;
  }
  const main = files["xl/workbook.xml"];
  if (size > MAX_UNZIPPED || !main) return null;
  let workbook = strFromU8(main);
  const rels = relsOf(files, "xl/workbook.xml");
  const named = new Set(
    premiers(balisesSeules(workbook, "definedName"), MAX_NAMES).map(
      (t) => `${attr(t, "localSheetId")}:${attr(t, "name")}`,
    ),
  );
  const sheets = premiers(balisesSeules(workbook, "sheet"), MAX_PARTS + 1);
  if (sheets.length > MAX_PARTS) return null;
  const has = (name: string, sheet: number) => named.has(`${sheet}:${name}`);
  const titles: string[] = [];
  let count = 0;
  // Chaque partie n'est lue qu'une fois : mille feuilles qui désignent la même ne la font pas relire mille fois.
  const seen = new Set<string>();
  const once = (path: string | undefined) => {
    if (!path || seen.has(path) || !Object.hasOwn(files, path)) return undefined;
    seen.add(path);
    return files[path];
  };
  for (const [i, tag] of sheets.entries()) {
    const path = rels.find((r) => r.id === attr(tag, "r:id"))?.path;
    if (attr(tag, "state") === "hidden" || attr(tag, "state") === "veryHidden") continue;
    const data = once(path);
    if (!data || !path) continue;
    yield;
    const xml = strFromU8(data);
    if (!xml.includes("<sheetData")) continue;
    const head = titled ? 1 : yield* headRows(xml);
    if (head && !has("_xlnm.Print_Titles", i))
      titles.push(
        `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${escaped(plain(attr(tag, "name") ?? "").replace(/'/g, "''"))}'!$1:$${head}</definedName>`,
      );
    if (hasPrintSetup(xml) || has("_xlnm.Print_Area", i)) continue;
    const upTo = widths(xml);
    let width = upTo(yield* lastFilled(xml));
    // Graphiques et images posés à droite des cellules.
    for (const r of relsOf(files, path).filter((x) => x.type.endsWith("/drawing")))
      for (const edge of yield* drawingEdges(strFromU8(once(r.path) ?? new Uint8Array())))
        width = Math.max(width, upTo(edge.columns) + edge.more);
    const fit = fitFor(width);
    if (!fit) continue;
    const setup = `<pageSetup paperSize="9" orientation="${fit.landscape ? "landscape" : "portrait"}" fitToWidth="${fit.across}" fitToHeight="0"/>`;
    files[path] = strToU8(withFitToPage(withPageSetup(xml, setup)));
    count++;
  }
  if (!count && !titles.length) return null;
  if (titles.length) {
    const list = titles.join("");
    // À sa place dans l'ordre imposé par le format : après les feuilles, leurs fonctions et les liens externes.
    const before = ["</externalReferences>", "</functionGroups>", "</sheets>"].find((t) => workbook.includes(t));
    if (workbook.includes("</definedNames>"))
      workbook = workbook.replace("</definedNames>", () => `${list}</definedNames>`);
    else if (before) workbook = workbook.replace(before, () => `${before}<definedNames>${list}</definedNames>`);
    files["xl/workbook.xml"] = strToU8(workbook);
  }
  return { bytes: yield* zipParMorceaux(files), fitted: count };
}
