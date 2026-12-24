/**
 * AltairPDF, « Excel en PDF » : une feuille plus large que la page était coupée en bandes de colonnes, dispersées sur des
 * pages différentes (chantier 20, tour 12). Règles pures.
 *
 * Une feuille dont l'auteur a réglé l'impression (échelle, paysage, zone, sauts de page) garde ses réglages.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

/** Largeur utile d'une page A4, en points, avec les marges d'Excel. */
const PORTRAIT = 495;
const LANDSCAPE = 740;
/** En dessous de cette échelle, le texte ne se lit plus : la feuille prend alors deux pages de large, ou plus. */
const SMALLEST = 0.5;
/** Classeur décompressé en mémoire : au-delà, il est converti tel quel. */
export const MAX_UNZIPPED = 200 * 1024 * 1024;

export const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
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

/** Largeur en points des colonnes 1 à `last`, colonnes masquées exclues. */
export function sheetWidth(xml: string, last: number): number {
  const format = /<sheetFormatPr[^>]*>/.exec(xml)?.[0] ?? "";
  const usual = Number(attr(format, "defaultColWidth") ?? 9.14);
  const points = (chars: number) => chars * 5.25;
  let width = last * points(usual);
  for (const [tag] of xml.matchAll(/<col\s[^>]*>/g)) {
    const from = Number(attr(tag, "min"));
    const to = Math.min(last, Number(attr(tag, "max")));
    if (!(from >= 1) || !(to >= from)) continue;
    const hidden = /\shidden="(1|true)"/.test(tag);
    width += (to - from + 1) * ((hidden ? 0 : points(Number(attr(tag, "width") ?? usual))) - points(usual));
  }
  return width;
}

/** L'auteur a déjà choisi comment cette feuille s'imprime. */
export function hasPrintSetup(xml: string): boolean {
  const setup = /<pageSetup\s[^>]*>/.exec(xml)?.[0] ?? "";
  const scale = attr(setup, "scale");
  return (
    /<pageSetUpPr[^>]*\sfitToPage="(1|true)"/.test(xml) ||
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
  const bare = xml.replace(/<pageSetup\s[^>]*\/>|<pageSetup\s[^>]*>\s*<\/pageSetup>/, "");
  const after =
    /<(headerFooter|rowBreaks|colBreaks|customProperties|cellWatches|ignoredErrors|smartTags|drawing|legacyDrawing|legacyDrawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)[\s/>]|<\/worksheet>/;
  // Un `extLst` peut aussi se trouver dans une mise en forme, avant : on ne cherche qu'après les cellules et les marges.
  const from = Math.max(0, bare.lastIndexOf("</sheetData>"), bare.lastIndexOf("<pageMargins"));
  const at = bare.slice(from).search(after);
  return at < 0 ? xml : bare.slice(0, from + at) + tag + bare.slice(from + at);
}

function withFitToPage(xml: string): string {
  if (/<pageSetUpPr[^>]*>/.test(xml)) return xml.replace(/<pageSetUpPr[^>]*\/>/, '<pageSetUpPr fitToPage="1"/>');
  if (/<sheetPr[^>]*\/>/.test(xml))
    return xml.replace(/<sheetPr([^>]*)\/>/, '<sheetPr$1><pageSetUpPr fitToPage="1"/></sheetPr>');
  if (/<sheetPr[\s>]/.test(xml)) return xml.replace("</sheetPr>", '<pageSetUpPr fitToPage="1"/></sheetPr>');
  return xml.replace(/<worksheet[^>]*>/, (m) => `${m}<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>`);
}

/** Dernière colonne occupée par une cellule remplie. */
function lastFilled(xml: string): number {
  let last = 0;
  for (const m of xml.matchAll(/<c\s[^>]*?\br="([A-Z]{1,3})\d+"[^>]*[^/]><(?:v|f|is)[\s>/]/g))
    last = Math.max(last, columnNumber(m[1]!));
  return last;
}

/** Bord droit de chaque dessin : après `columns` colonnes, plus `more` points. */
function drawingEdges(xml: string): { columns: number; more: number }[] {
  const points = (emu: string | undefined) => Number(emu ?? 0) / 12700;
  return [...xml.matchAll(/<(?:\w+:)?(one|two)CellAnchor[\s>].*?<\/(?:\w+:)?\1CellAnchor>/gs)].map(([a, kind]) => {
    const at = (tag: string) =>
      new RegExp(`<(?:\\w+:)?${tag}>\\s*<(?:\\w+:)?col>(\\d{1,5})<.*?colOff>(-?\\d+)<`, "s").exec(a);
    const corner = at(kind === "one" ? "from" : "to");
    const wide = kind === "one" ? points(/<(?:\w+:)?ext\s[^>]*?cx="(\d+)"/.exec(a)?.[1]) : 0;
    return { columns: Number(corner?.[1] ?? 0), more: points(corner?.[2]) + wide };
  });
}

/** Lignes figées, ou première ligne d'une feuille filtrée : ce sont ses titres. */
function headRows(xml: string): number {
  const pane = /<pane\s[^>]*>/.exec(xml)?.[0] ?? "";
  const frozen = /state="frozen/.test(pane) ? Number(attr(pane, "ySplit") ?? 0) : 0;
  if (frozen >= 1 && frozen <= 10) return Math.floor(frozen);
  if (/<autoFilter\s[^>]*ref="\$?[A-Z]+\$?1[:"]/.test(xml)) return 1;
  // Première ligne tout en texte, présentée autrement que la deuxième : des titres de colonnes.
  const [first, second] = [1, 2].map((n) => {
    const row = new RegExp(`<row\\s[^>]*\\br="${n}"[^>]*>(.*?)</row>`, "s").exec(xml)?.[1] ?? "";
    return [...row.matchAll(/<c\s[^>]*[^/]>(?=<(?:v|f|is)[\s>/])/g)].map(([t]) => t);
  });
  const words = first!.length >= 3 && second!.length >= 3 && first!.every((t) => /\st="(s|inlineStr)"/.test(t));
  return words && first!.every((t, i) => !second![i] || attr(t, "s") !== attr(second![i], "s")) ? 1 : 0;
}

export const relsOf = (files: Record<string, Uint8Array>, part: string) => {
  const cut = part.lastIndexOf("/");
  const rels = files[`${part.slice(0, cut)}/_rels/${part.slice(cut + 1)}.rels`];
  return [...(rels ? strFromU8(rels) : "").matchAll(/<Relationship\s[^>]*>/g)].map(([t]) => {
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
export function fitSheets(book: Uint8Array, titled = false): { bytes: Uint8Array; fitted: number } | null {
  let size = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(book, { filter: (f) => (size += f.originalSize) <= MAX_UNZIPPED });
  } catch {
    return null;
  }
  const main = files["xl/workbook.xml"];
  if (size > MAX_UNZIPPED || !main) return null;
  let workbook = strFromU8(main);
  const rels = relsOf(files, "xl/workbook.xml");
  const named = [...workbook.matchAll(/<definedName\s[^>]*>/g)].map(([t]) => t);
  const has = (name: string, sheet: number) =>
    named.some((t) => attr(t, "name") === name && attr(t, "localSheetId") === String(sheet));
  const titles: string[] = [];
  let fitted = 0;
  [...workbook.matchAll(/<sheet\s[^>]*>/g)].forEach(([tag], i) => {
    const path = rels.find((r) => r.id === attr(tag, "r:id"))?.path;
    const data = path ? files[path] : undefined;
    if (!data || !path || attr(tag, "state") === "hidden" || attr(tag, "state") === "veryHidden") return;
    const xml = strFromU8(data);
    if (!xml.includes("<sheetData")) return;
    const head = titled ? 1 : headRows(xml);
    if (head && !has("_xlnm.Print_Titles", i))
      titles.push(
        `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${escaped(plain(attr(tag, "name") ?? "").replace(/'/g, "''"))}'!$1:$${head}</definedName>`,
      );
    if (hasPrintSetup(xml) || has("_xlnm.Print_Area", i)) return;
    let width = sheetWidth(xml, lastFilled(xml));
    // Graphiques et images posés à droite des cellules.
    for (const r of relsOf(files, path).filter((x) => x.type.endsWith("/drawing")))
      for (const edge of drawingEdges(strFromU8(files[r.path] ?? new Uint8Array())))
        width = Math.max(width, sheetWidth(xml, edge.columns) + edge.more);
    const fit = fitFor(width);
    if (!fit) return;
    const setup = `<pageSetup paperSize="9" orientation="${fit.landscape ? "landscape" : "portrait"}" fitToWidth="${fit.across}" fitToHeight="0"/>`;
    files[path] = strToU8(withFitToPage(withPageSetup(xml, setup)));
    fitted++;
  });
  if (!fitted && !titles.length) return null;
  if (titles.length) {
    if (/<\/definedNames>/.test(workbook))
      workbook = workbook.replace("</definedNames>", `${titles.join("")}</definedNames>`);
    else
      workbook = workbook.replace(
        /(<externalReferences>.*?<\/externalReferences>|<\/sheets>(?:\s*<functionGroups.*?(?:<\/functionGroups>|\/>))?)(?!.*<externalReferences>)/s,
        (m) => `${m}<definedNames>${titles.join("")}</definedNames>`,
      );
    files["xl/workbook.xml"] = strToU8(workbook);
  }
  return { bytes: zipSync(files, { level: 1 }), fitted };
}
