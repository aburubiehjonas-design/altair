/**
 * AltairPDF : du nom d'une police dans un PDF à celui d'une police d'Office. Un nom qu'Office ne connaît pas
 * (« NimbusRomNo9L-Medi », « CMBX12 », « HelveticaNeueLTStd-Bd ») était affiché dans une police de secours, plus large,
 * et perdait son gras. Règles pures.
 */

/** Famille lue sans espaces ni majuscules → police que tout Word possède, de la même largeur ou presque. */
const FAMILIES: [RegExp, string][] = [
  [/^(arialnarrow|liberationsansnarrow)/, "Arial Narrow"],
  [/^arial-?black/, "Arial Black"],
  [/^arialunicode/, "Arial Unicode MS"],
  [/^arialrounded/, "Arial Rounded MT Bold"],
  [/^(arial(?!ic)|helvetica|nimbussan|liberationsans|texgyreheros|cmss|sfss|lmsans)/, "Arial"],
  [/^(times|nimbusrom|liberationserif|texgyretermes(?!math)|stixtwotext)/, "Times New Roman"],
  // Polices de LaTeX : Office n'a pas les siennes, Times est la plus proche en largeur.
  [/^(cm(r|bx|b|ti|sl|csc|bxti)|sf(rm|bx|ti|sl|bi)|lmroman)\d|^computermodern/, "Times New Roman"],
  [/^(courier|nimbusmon|liberationmono|texgyrecursor|[a-z]{2,4}courier\d|cmtt|sftt|lmmono)/, "Courier New"],
  [/^(calibri|carlito)/, "Calibri"],
  [/^(cambria|caladea)/, "Cambria"],
  [/^(texgyrepagella|urwpalladio|palatino)/, "Palatino Linotype"],
  [/^(centuryschoolbook|newcenturyschlbk|texgyreschola)/, "Century Schoolbook"],
  [/^(bookman|urwbookman|texgyrebonum)/, "Bookman Old Style"],
  [/^franklingothicbook/, "Franklin Gothic Book"],
  [/^(itc)?franklingothic(std)?-?(demi|heavy|black|bold)/, "Franklin Gothic Demi"],
  [/^(itc)?franklingothic/, "Franklin Gothic Medium"],
  [/^gillsansmt/, "Gill Sans MT"],
  [/^microsoftyahei/, "Microsoft YaHei"],
  [/^simsun/, "SimSun"],
  [/^nsimsun/, "NSimSun"],
  [/^simhei/, "SimHei"],
  [/^kaiti/, "KaiTi"],
  [/^fangsong/, "FangSong"],
  [/^ms-?mincho/, "MS Mincho"],
  [/^ms-?gothic/, "MS Gothic"],
  [/^opensymbol/, "OpenSymbol"],
  [/^freeserif/, "FreeSerif"],
  [/^freesans/, "FreeSans"],
  [/^freemono/, "FreeMono"],
];
const NARROW = /(?:Cn|Cond|Condensed|Narrow)(?=$|[A-Z\d-])/;

/** Gras et italique écrits en toutes lettres, ou en abrégé après le tiret (« -BdIt », « -Medi », « -Obl »). */
function looks(base: string): { bold: boolean; italic: boolean } {
  const style = /[-,.]([^-,.]*)$/.exec(base)?.[1] ?? "";
  return {
    bold:
      /bold|black|heavy/i.test(base) ||
      /(?:^|[a-z])(?:Bd|Hv|Blk|Demi|Medi)(?=$|[A-Z])/.test(style) ||
      style === "B" ||
      /^(?:CMBX|CMB\d|CMSSBX|SFB[XI])/.test(base),
    italic:
      /italic|oblique/i.test(base) ||
      /(?:^|[a-z])(?:It|Ital|Obl)$/.test(style) ||
      style === "I" ||
      /^(?:CM(?:TI|SL|BXTI)|SF(?:TI|SL|BI))\d/.test(base),
  };
}

/** Nom de code donné par un logiciel d'édition (« AdvOT1ef757c0 », « TT10F6t00 », « F1 », « CCHNormal8 ») : il ne dit rien de la police. */
export const isCode = (name: string) =>
  /^(?:adv(?:ot|ps?|tt)[0-9a-f]{4}|tt[0-9a-f]+t\d|t\d_\d|f\d+$|cidfont)/i.test(name) ||
  /^[A-Z]{2,5}(?:Normal|Condensed|Bold|Italic)+\d+$/.test(name);

/** Police qu'Office a, sous ce nom ou sous un autre. */
const inOffice = (name: string) =>
  FAMILIES.find(([re]) =>
    re.test(
      name
        .replace(/^[A-Z]{6}\+/, "")
        .toLowerCase()
        .replace(/\s/g, ""),
    ),
  )?.[1];
/** Nom écrit avec des espaces (« Computer Modern ») : lisible tel quel, il ne change que si Office a une autre police pour lui. */
export const alreadyNamed = (name: string) => name.includes(" ") && !inOffice(name);

/** Nom de police d'un PDF (« ABCDEF+OpenSans-BoldItalic ») → police Word, gras et italique. */
export function fontOf(name: string): { font: string; bold: boolean; italic: boolean } {
  const base = name.replace(/^[A-Z]{6}\+/, "");
  const family = base.split(/[-,]/)[0]!.replace(/(PSMT|PS|MT)$/, "");
  const found = inOffice(name);
  const known = found === "Arial" && NARROW.test(base) ? "Arial Narrow" : found;
  const bare = family.replace(/(Semi|Extra|Ultra)?(Bold|Black|Heavy|Italic|Oblique|Regular|Light|Medium)+$/, "");
  return {
    font:
      known ??
      ((bare || family)
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/^PTS/, "PT S")
        .replace(/^Deja Vu/, "DejaVu")
        .trim() ||
        "Arial"),
    ...looks(base),
    // Déjà grasse : Word l'épaissirait encore.
    ...(known === "Arial Black" ? { bold: false } : {}),
  };
}

/**
 * Polices des cadres de Word (« Même mise en page ») : même règle, un réglage de texte (`w:rPr`) à la fois.
 */
export function wordFonts(given: string, chosen?: (name: string) => string | undefined): string {
  const name = /<w:rFonts\b[^>]*\bw:ascii="([^"&]*)"/.exec(given)?.[1];
  if (!name) return given;
  const { bold, italic, font: spelled } = fontOf(name);
  const font = chosen?.(name) ?? spelled;
  if (font === name) return given;
  // LibreOffice écrit « pas gras » pour un nom qu'il ne connaît pas (« CCHBold8 ») : le nom, lui, le dit.
  const props = given.replace(/<w:([bi]) w:val="(?:false|0)"\/>/g, (all, k: string) =>
    (k === "b" ? bold : italic) ? "" : all,
  );
  const flags =
    (bold && !/<w:b(?:\/| )/.test(props) ? "<w:b/>" : "") + (italic && !/<w:i(?:\/| )/.test(props) ? "<w:i/>" : "");
  return props
    .replace(/(\bw:(?:ascii|hAnsi|eastAsia|cs)=")([^"]*)"/g, (all, at: string, was: string) =>
      was === name ? `${at}${font}"` : all,
    )
    .replace(/<w:rFonts\b[^>]*>/, (tag) => tag + flags);
}
