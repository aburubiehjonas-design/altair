/**
 * Planning du mois en Excel (.xlsx), même présentation que le PDF pour la comptable (`planning-month-pdf.ts`) :
 * salariés groupés par poste, heures du contrat, une colonne par jour (heures, « R », codes d'absence colorés),
 * totaux Heures / Jours travaillés / Bande d'heures / jours par type, ligne TOTAL et légende sous le tableau.
 * Écrit sans dépendance de tableur (fflate, comme `src/lib/reports/xlsx.ts`). Une demi-journée ne peut pas colorer
 * une demi-case dans Excel : la case prend la couleur de l'absence et le texte « ½ ».
 */
import { strToU8, zipSync } from "fflate";
import {
  GRID_CODES,
  SIGNATURE_TONE,
  fmtCount,
  gridStyle,
  gridSummary,
  type MonthGridInput,
} from "./planning-month-grille";

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const argb = (hex: string) => `FF${hex.slice(1).toUpperCase()}`;
function col(i: number) {
  let n = i + 1,
    out = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    out = String.fromCharCode(65 + m) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

type Style = {
  bg?: string;
  fg?: string;
  bold?: boolean;
  size?: number;
  align?: "left" | "center" | "right";
  border?: boolean;
  weekLeft?: boolean;
  wrap?: boolean;
};

/** Registre des styles : chaque combinaison distincte devient un `xf` (police, remplissage, bordure). */
function styles() {
  const fonts: string[] = ['<font><sz val="10"/><name val="Calibri"/></font>'];
  const fills: string[] = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
  ];
  const borders: string[] = ["<border/>"];
  const xfs: string[] = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  const idx = (arr: string[], v: string) => {
    const i = arr.indexOf(v);
    if (i >= 0) return i;
    arr.push(v);
    return arr.length - 1;
  };
  const thin = '<color rgb="FFC9C3B8"/>';
  const memo = new Map<string, number>();
  return {
    id(s: Style) {
      const key = JSON.stringify(s);
      const hit = memo.get(key);
      if (hit !== undefined) return hit;
      const font = idx(
        fonts,
        `<font>${s.bold ? "<b/>" : ""}<sz val="${s.size ?? 10}"/>${s.fg ? `<color rgb="${argb(s.fg)}"/>` : ""}<name val="Calibri"/></font>`,
      );
      const fill = s.bg
        ? idx(
            fills,
            `<fill><patternFill patternType="solid"><fgColor rgb="${argb(s.bg)}"/><bgColor indexed="64"/></patternFill></fill>`,
          )
        : 0;
      const border = s.border
        ? idx(
            borders,
            `<border>${s.weekLeft ? '<left style="medium"><color rgb="FF8A8478"/></left>' : `<left style="thin">${thin}</left>`}<right style="thin">${thin}</right><top style="thin">${thin}</top><bottom style="thin">${thin}</bottom><diagonal/></border>`,
          )
        : 0;
      const align =
        s.align || s.wrap
          ? `<alignment${s.align ? ` horizontal="${s.align}"` : ""} vertical="center"${s.wrap ? ' wrapText="1"' : ""}/>`
          : "";
      xfs.push(
        `<xf numFmtId="0" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyFont="1" applyFill="1" applyBorder="1"${align ? ' applyAlignment="1"' : ""}>${align}</xf>`,
      );
      memo.set(key, xfs.length - 1);
      return xfs.length - 1;
    },
    xml: () => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="${fonts.length}">${fonts.join("")}</fonts><fills count="${fills.length}">${fills.join("")}</fills><borders count="${borders.length}">${borders.join("")}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs></styleSheet>`,
  };
}

const NAVY = "#0C3974",
  RED = "#C42F33",
  MUTED = "#73737A",
  BAND = "#F4F0E6",
  WEEKEND = "#F7F5F0";

export function renderMonthPlanningXlsx(p: MonthGridInput): Uint8Array {
  const st = styles();
  const {
    legend,
    countCols,
    counts,
    hasHalf,
    hasBank,
    sum,
    workedAll,
    rules,
    hasMeals,
    mealsAll,
    hasAdvance,
    hasSeizure,
    hasSignature,
    allRows,
  } = gridSummary(p);
  const nd = p.days.length;
  // Colonnes : A salarié, B contrat, puis les jours, Heures, Jours trav., [Bande], un total par code.
  // v0.267 : puis [Repas AN], [Acompte], [Saisie sur salaire] avant les totaux par code.
  const cDay = (i: number) => 2 + i,
    cHours = 2 + nd,
    cDays = cHours + 1,
    cBank = cDays + 1;
  const cMeal = cBank + (hasBank ? 1 : 0),
    cAdv = cMeal + (hasMeals ? 1 : 0),
    cSeiz = cAdv + (hasAdvance ? 1 : 0);
  const cCnt = (k: number) => cSeiz + (hasSeizure ? 1 : 0) + k;
  const PAYBG = "#FFF6E8",
    PAYFG = "#7A4B00";
  // v0.323 : dernière colonne « Signature salarié » (texte : signé le…, partiel, non signé).
  const cSig = cCnt(countCols.length);
  const last = cSig - (hasSignature ? 0 : 1);
  const monday = (i: number) => i > 0 && p.days[i - 1]!.weekday === "D";

  const rows: string[] = [];
  const merges: string[] = [];
  let r = 0;
  const row = (cells: { c: number; v: string | number | null; s: number }[], height?: number) => {
    r += 1;
    const xml = cells
      .filter((x) => x.v !== null || x.s)
      .map((x) => {
        const ref = `${col(x.c)}${r}`;
        if (x.v === null || x.v === "") return `<c r="${ref}" s="${x.s}"/>`;
        if (typeof x.v === "number") return `<c r="${ref}" s="${x.s}"><v>${x.v}</v></c>`;
        return `<c r="${ref}" s="${x.s}" t="inlineStr"><is><t xml:space="preserve">${esc(x.v)}</t></is></c>`;
      })
      .join("");
    rows.push(`<row r="${r}"${height ? ` ht="${height}" customHeight="1"` : ""}>${xml}</row>`);
  };
  const num = (n: number) => (n ? n : null);

  // Titre.
  row([{ c: 0, v: `Planning ${p.monthLabel}`, s: st.id({ bold: true, size: 16, fg: NAVY }) }], 24);
  row([
    { c: 0, v: p.establishment, s: st.id({ fg: MUTED }) },
    { c: cHours, v: `Total des heures du mois : ${p.totalHours}`, s: st.id({ bold: true, fg: NAVY }) },
  ]);
  row([{ c: 0, v: p.status, s: st.id({ fg: MUTED, size: 9 }) }]);
  r += 1;
  rows.push(`<row r="${r}"/>`);
  const headRow = r + 1;

  // En-tête.
  const head = (s: Style) => st.id({ bold: true, border: true, align: "center", wrap: true, size: 9, ...s });
  row(
    [
      { c: 0, v: "Salarié", s: head({ align: "left", fg: MUTED }) },
      { c: 1, v: "Contrat h/sem", s: head({ fg: MUTED, size: 8 }) },
      ...p.days.map((d, i) => ({
        c: cDay(i),
        v: `${d.weekday}\n${d.day}`,
        s: head({
          fg: d.holiday ? RED : undefined,
          bg: d.weekend || d.holiday ? WEEKEND : undefined,
          weekLeft: monday(i),
        }),
      })),
      { c: cHours, v: "Heures", s: head({ fg: NAVY, bg: BAND }) },
      { c: cDays, v: "Jours trav.", s: head({ fg: NAVY, bg: BAND, size: 8 }) },
      ...(hasBank ? [{ c: cBank, v: "Bande d'heures", s: head({ fg: NAVY, bg: BAND, size: 8 }) }] : []),
      ...(hasMeals ? [{ c: cMeal, v: "Repas AN (nb)", s: head({ fg: PAYFG, bg: PAYBG, size: 8 }) }] : []),
      ...(hasAdvance ? [{ c: cAdv, v: "Acompte", s: head({ fg: PAYFG, bg: PAYBG, size: 8 }) }] : []),
      ...(hasSeizure ? [{ c: cSeiz, v: "Saisie sur salaire", s: head({ fg: PAYFG, bg: PAYBG, size: 8 }) }] : []),
      ...countCols.map((c, k) => ({ c: cCnt(k), v: c.code, s: head({ fg: c.fg, bg: c.bg }) })),
      ...(hasSignature ? [{ c: cSig, v: "Signature salarié", s: head({ fg: NAVY, bg: BAND, size: 8 }) }] : []),
    ],
    30,
  );

  for (const g of p.groups) {
    row([
      { c: 0, v: g.name.toUpperCase(), s: st.id({ bold: true, fg: NAVY, bg: BAND, border: true, size: 9 }) },
      ...Array.from({ length: last }, (_, j) => ({ c: j + 1, v: null, s: st.id({ bg: BAND, border: true }) })),
    ]);
    merges.push(`A${r}:${col(last)}${r}`);
    for (const x of g.rows) {
      const rc = counts.get(x)!;
      row([
        { c: 0, v: x.name, s: st.id({ border: true }) },
        { c: 1, v: x.contract || "-", s: st.id({ border: true, align: "center", fg: x.contract ? undefined : MUTED }) },
        ...x.cells.map((c, i) => {
          const d = p.days[i]!;
          const half = c.half ? gridStyle(c.half) : null;
          const s = half ?? gridStyle(c.style);
          const plain = !half && (c.style === "work" || c.style === "off");
          const text0 = half ? `${c.text} ½${half.code}` : c.halfDay ? `½${c.text}` : c.text;
          const text = c.meals ? `${text0} 🍽` : text0;
          return {
            c: cDay(i),
            v: text,
            s: st.id({
              border: true,
              align: "center",
              weekLeft: monday(i),
              bold: !plain && c.style !== "work",
              size: 9,
              bg: plain ? (d.weekend || d.holiday ? WEEKEND : undefined) : s.bg,
              fg: half ? "#1C1C21" : s.fg,
            }),
          };
        }),
        { c: cHours, v: x.hours, s: st.id({ border: true, bold: true, align: "right" }) },
        { c: cDays, v: x.workedDays, s: st.id({ border: true, align: "center" }) },
        ...(hasBank
          ? [
              {
                c: cBank,
                v: x.bank ?? "",
                s: st.id({
                  border: true,
                  bold: true,
                  align: "center",
                  fg: x.bank?.startsWith("+") ? "#9A4A12" : x.bank?.startsWith("-") ? "#A3242A" : "#1F6B3A",
                }),
              },
            ]
          : []),
        ...(hasMeals
          ? [{ c: cMeal, v: num(x.meals ?? 0), s: st.id({ border: true, bold: true, align: "center", fg: PAYFG }) }]
          : []),
        ...(hasAdvance
          ? [{ c: cAdv, v: x.acompte ?? "", s: st.id({ border: true, bold: true, align: "right", fg: PAYFG }) }]
          : []),
        ...(hasSeizure
          ? [{ c: cSeiz, v: x.saisie ?? "", s: st.id({ border: true, bold: true, align: "right", fg: PAYFG }) }]
          : []),
        ...countCols.map((c, k) => ({
          c: cCnt(k),
          v: num(rc.get(c.code) ?? 0),
          s: st.id({ border: true, bold: true, align: "center", fg: c.fg }),
        })),
        ...(hasSignature
          ? [
              {
                c: cSig,
                v: x.signature?.label ?? "",
                s: st.id({
                  border: true,
                  bold: true,
                  align: "center",
                  size: 9,
                  fg: x.signature ? SIGNATURE_TONE[x.signature.status] : MUTED,
                }),
              },
            ]
          : []),
      ]);
    }
  }
  const tot = st.id({ bold: true, fg: NAVY, bg: BAND, border: true, align: "center" });
  row([
    { c: 0, v: "TOTAL", s: st.id({ bold: true, fg: NAVY, bg: BAND, border: true }) },
    ...Array.from({ length: cHours - 1 }, (_, j) => ({ c: j + 1, v: null, s: st.id({ bg: BAND, border: true }) })),
    { c: cHours, v: p.totalHours, s: st.id({ bold: true, fg: NAVY, bg: BAND, border: true, align: "right" }) },
    { c: cDays, v: workedAll, s: tot },
    ...(hasBank ? [{ c: cBank, v: null, s: tot }] : []),
    ...(hasMeals ? [{ c: cMeal, v: num(mealsAll), s: tot }] : []),
    ...(hasAdvance ? [{ c: cAdv, v: null, s: tot }] : []),
    ...(hasSeizure ? [{ c: cSeiz, v: null, s: tot }] : []),
    ...countCols.map((c, k) => ({ c: cCnt(k), v: num(sum(c.code)), s: tot })),
    ...(hasSignature ? [{ c: cSig, v: null, s: tot }] : []),
  ]);
  const lastTableRow = r;

  // Légende.
  r += 1;
  rows.push(`<row r="${r}"/>`);
  row([{ c: 0, v: "Légende", s: st.id({ bold: true, fg: NAVY, size: 11 }) }]);
  // Code dans la colonne A (case colorée), libellé à côté sur plusieurs colonnes fusionnées.
  const legendLine = (code: string, s: number, label: string) => {
    row([
      { c: 0, v: code, s },
      { c: 1, v: label, s: st.id({}) },
    ]);
    merges.push(`B${r}:${col(Math.min(last, 20))}${r}`);
  };
  for (const l of legend)
    legendLine(l.code, st.id({ bg: l.bg, fg: l.fg, bold: l.key !== "work", border: true, align: "center" }), l.label);
  if (hasHalf)
    legendLine(
      `4h ½${GRID_CODES.maladie!.code}`,
      st.id({ bg: GRID_CODES.maladie!.bg, border: true, align: "center", size: 9 }),
      "Demi-journée d'absence (comptée 0,5 jour dans les totaux), avec les heures travaillées ce jour-là",
    );
  // Règles de paie des codes présents dans le mois (v0.264) : code, jours du mois, règle.
  r += 1;
  rows.push(`<row r="${r}"/>`);
  row([{ c: 0, v: "Règles de paie des absences du mois", s: st.id({ bold: true, fg: NAVY, size: 11 }) }]);
  for (const l of rules) {
    row([
      { c: 0, v: l.code, s: st.id({ bg: l.bg, fg: l.fg, bold: true, border: true, align: "center" }) },
      { c: 1, v: fmtCount(l.days) || "-", s: st.id({ align: "center" }) },
      { c: 2, v: `${l.label} : ${l.rule}`, s: st.id({ wrap: true }) },
    ]);
    merges.push(`C${r}:${col(Math.min(last, 30))}${r}`);
  }
  // Signatures des salariés (v0.323) : périodes signées, date et heure, pour un contrôle (URSSAF, inspection du travail).
  if (hasSignature) {
    r += 1;
    rows.push(`<row r="${r}"/>`);
    row([{ c: 0, v: "Signatures des salariés (horaires du mois)", s: st.id({ bold: true, fg: NAVY, size: 11 }) }]);
    for (const x of allRows) {
      if (!x.signature) continue;
      const per = (x.signature.periods ?? []).map((q) => `${q.label} : ${q.signedAt}`).join(" ; ");
      row([
        { c: 0, v: x.name, s: st.id({ bold: true }) },
        {
          c: 1,
          v: `${x.signature.label}${per ? ` (${per})` : ""}`,
          s: st.id({ fg: SIGNATURE_TONE[x.signature.status] }),
        },
      ]);
      merges.push(`B${r}:${col(Math.min(last, 30))}${r}`);
    }
  }
  r += 1;
  rows.push(`<row r="${r}"/>`);
  row([
    {
      c: 0,
      v: "Repères du droit du travail et de la CCN HCR (vérifiés le 08/12/2026) : le gestionnaire de paie confirme le traitement exact.",
      s: st.id({ fg: MUTED, size: 9 }),
    },
  ]);
  r += 1;
  rows.push(`<row r="${r}"/>`);
  row([
    {
      c: 0,
      v: `Heures : validées, sinon pointées, sinon planifiées (pauses déduites). Colonnes de droite : nombre de jours par type dans le mois${hasBank ? " ; Bande d'heures : solde du compteur en fin de mois" : ""}. Document de gestion établi à partir du planning, pour préparer la paie. ALTAIR · ${p.generatedAt}`,
      s: st.id({ fg: MUTED, size: 9 }),
    },
  ]);

  const widths = [
    26,
    8,
    ...p.days.map(() => 5.6),
    9,
    7,
    ...(hasBank ? [9] : []),
    ...(hasMeals ? [8] : []),
    ...(hasAdvance ? [11] : []),
    ...(hasSeizure ? [11] : []),
    ...countCols.map(() => 5),
    ...(hasSignature ? [16] : []),
  ];
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${col(last)}${r}"/><sheetViews><sheetView workbookViewId="0" zoomScale="90"><pane xSplit="2" ySplit="${headRow}" topLeftCell="C${headRow + 1}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="16"/><cols>${widths.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${rows.join("")}</sheetData>${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : ""}<pageMargins left="0.25" right="0.25" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  void lastTableRow;
  const name = esc(`Planning ${p.monthLabel}`.replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    "xl/styles.xml": strToU8(st.xml()),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  });
}
