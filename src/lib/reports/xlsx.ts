/**
 * Fichier Excel (.xlsx) minimal, sans dépendance de tableur : une feuille, une ligne d'en-tête en gras, colonnes figées.
 * Les montants arrivent déjà formatés à la française (« 1234,56 ») : ils sont écrits comme nombres en remplaçant la virgule
 * par un point, sans passer par un nombre JavaScript (aucun arrondi possible). Les colonnes de montants désignées s'affichent
 * en euros (« 1 234,56 € ») ; les dates « JJ/MM/AAAA » deviennent de vraies dates Excel (tri et filtres). Filtres sur l'en-tête.
 */
import { strToU8, zipSync } from "fflate";

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Caractères de contrôle interdits en XML.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

/** « 1234,56 », « -12 », 3 : écrit comme nombre ; le reste (dates, codes, libellés, « 10 % ») reste du texte. */
export function numericCell(v: string | number | null): string | null {
  if (v === null) return null;
  const s = String(v);
  if (!/^-?\d{1,15}(,\d{1,6})?$/.test(s)) return null;
  if (/^-?0\d/.test(s)) return null; // « 0612… » : un numéro, pas un nombre.
  // Au-delà de 11 chiffres, Excel affiche « 3,01762E+12 » : un SIRET ou un code-barres reste du texte.
  if (/^\d{12,}$/.test(s)) return null;
  return s.replace(",", ".");
}

/** « 02/11/2026 » → numéro de série Excel (jours depuis le 30/12/1899, calcul en entiers) ; sinon null. */
export function dateSerial(v: string | number | null): number | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (
    back.getUTCFullYear() !== y ||
    back.getUTCMonth() !== mo - 1 ||
    back.getUTCDate() !== d ||
    t < Date.UTC(1900, 2, 1)
  )
    return null; // avant mars 1900 : décalage du calendrier Excel
  return Math.round((t - Date.UTC(1899, 11, 30)) / 86_400_000);
}

function colName(i: number): string {
  let n = i + 1,
    out = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    out = String.fromCharCode(65 + m) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Styles : 1 en-tête en gras, 2 montant en euros, 3 date, 4 nombre à deux décimales, 5 à 7 pourcentage (0 à 2 décimales). */
const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/><numFmt numFmtId="166" formatCode="0.0%"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`;

/** Styles communs, plus un format de nombre par mesure rencontrée. */
const withFormats = (codes: string[]) =>
  codes.length
    ? STYLES.replace(
        /<numFmts count="3">(.*?)<\/numFmts>/,
        (_, own: string) =>
          `<numFmts count="${3 + codes.length}">${own}${codes.map((c, i) => `<numFmt numFmtId="${167 + i}" formatCode="${esc(c)}"/>`).join("")}</numFmts>`,
      )
        .replace('<cellXfs count="8">', `<cellXfs count="${8 + codes.length}">`)
        .replace(
          "</cellXfs>",
          `${codes.map((_, i) => `<xf numFmtId="${167 + i}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join("")}</cellXfs>`,
        )
    : STYLES;

/** Prix de plus de deux décimales (« 0,2436 € » la pièce) : affiché en entier, l'œuf à 0,24 € faisait douter du calcul (C03-303). */
const PRECISE_EUROS = '#,##0.00##\\ "€"';
const euroStyle = (num: string) => (/\.\d{2}\d*[1-9]/.test(num) ? 8 : 2);

export function xlsxDoc(
  sheetName: string,
  head: string[],
  rows: (string | number | null)[][],
  opts: { moneyColumns?: readonly string[] } = {},
): Uint8Array {
  const money = new Set(head.flatMap((h, j) => (opts.moneyColumns?.includes(h) ? [j] : [])));
  const cell = (v: string | number | null, ref: string, bold = false, col = -1) => {
    const num = bold ? null : numericCell(v);
    if (num !== null) return `<c r="${ref}"${money.has(col) ? ` s="${euroStyle(num)}"` : ""}><v>${num}</v></c>`;
    const serial = bold ? null : dateSerial(v);
    if (serial !== null) return `<c r="${ref}" s="3"><v>${serial}</v></c>`;
    if (v === null || v === "") return "";
    return `<c r="${ref}" t="inlineStr"${bold ? ' s="1"' : ""}><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
  };
  const line = (r: (string | number | null)[], i: number, bold = false) =>
    `<row r="${i + 1}">${r.map((v, j) => cell(v, `${colName(j)}${i + 1}`, bold, j)).join("")}</row>`;
  const widths = head.map((h, j) =>
    Math.min(60, Math.max(h.length, ...rows.slice(0, 500).map((r) => String(r[j] ?? "").length)) + 2),
  );
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${[line(head, 0, true), ...rows.map((r, i) => line(r, i + 1))].join("")}</sheetData>${head.length ? `<autoFilter ref="A1:${colName(head.length - 1)}${rows.length + 1}"/>` : ""}</worksheet>`;
  const name = esc(sheetName.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Export");
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    "_rels/.rels": strToU8(ROOT_RELS),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    "xl/styles.xml": strToU8(withFormats([PRECISE_EUROS])),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  });
}

/** Case d'un classeur : texte, nombre (écriture décimale « 1234.56 ») ou date (numéro de série Excel). */
/** `unit` : unité affichée après le nombre (« 1,4 °C »), qui reste un nombre pour les calculs. */
/** `percent` : pourcentage affiché avec ce nombre de décimales (`number` vaut 0.055 pour « 5,5 % »). */
export type BookCell =
  { text: string } | { number: string; euros?: boolean; percent?: number; unit?: string } | { date: number };

/** Classeur de plusieurs feuilles, sans ligne d'en-tête imposée (conversion d'un document en tableur). */
export function xlsxBook(sheets: { name: string; rows: (BookCell | null)[][] }[]): Uint8Array {
  // Un format par unité et par nombre de décimales, à la suite des styles communs.
  const measures: string[] = [];
  const measureStyle = (number: string, unit: string) => {
    const decimals = /\.(\d+)$/.exec(number)?.[1]?.length ?? 0;
    const code = `#,##0${decimals ? `.${"0".repeat(decimals)}` : ""}" ${unit.replace(/"/g, "")}"`;
    if (!measures.includes(code)) measures.push(code);
    return ` s="${8 + measures.indexOf(code)}"`;
  };
  const cell = (v: BookCell | null, ref: string) => {
    if (!v) return "";
    if ("number" in v && v.unit) return `<c r="${ref}"${measureStyle(v.number, v.unit)}><v>${v.number}</v></c>`;
    if ("number" in v) {
      const percent = v.percent === undefined ? "" : ` s="${5 + Math.min(2, v.percent)}"`;
      const style = percent || (v.euros ? ' s="2"' : /\.\d{2}$/.test(v.number) ? ' s="4"' : "");
      return `<c r="${ref}"${style}><v>${v.number}</v></c>`;
    }
    if ("date" in v) return `<c r="${ref}" s="3"><v>${v.date}</v></c>`;
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v.text)}</t></is></c>`;
  };
  const files: Record<string, Uint8Array> = {};
  const used = new Set<string>();
  const names = sheets.map((s, i) => {
    let n =
      s.name
        .replace(/[\\/?*[\]:]/g, " ")
        .slice(0, 31)
        .trim() || `Feuille ${i + 1}`;
    if (used.has(n.toLowerCase())) n = `${n.slice(0, 26)} ${i + 1}`;
    used.add(n.toLowerCase());
    return n;
  });
  sheets.forEach((s, i) => {
    const cols = s.rows.reduce((n, r) => Math.max(n, r.length), 0);
    const width = (j: number) =>
      s.rows.reduce((n, r) => {
        const v = r[j];
        // Une ligne d'une seule case (titre, phrase) déborde à droite : elle n'élargit pas la première colonne.
        if (!v || r.filter(Boolean).length === 1) return n;
        return Math.max(
          n,
          "text" in v ? v.text.length : "number" in v ? v.number.length + 3 + (v.unit?.length ?? 0) : 10,
        );
      }, 8);
    const widths = Array.from({ length: cols }, (_, j) => Math.min(60, width(j) + 2));
    const rows = s.rows
      .map((r, k) => `<row r="${k + 1}">${r.map((v, j) => cell(v, `${colName(j)}${k + 1}`)).join("")}</row>`)
      .join("");
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols ? `<cols>${widths.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : ""}<sheetData>${rows}</sheetData></worksheet>`,
    );
  });
  const n = sheets.length;
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    "_rels/.rels": strToU8(ROOT_RELS),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((s, i) => `<sheet name="${esc(s)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    "xl/styles.xml": strToU8(withFormats(measures)),
    ...files,
  });
}
