/**
 * Planning du mois en PDF (A4 paysage), pour la ou le comptable : un tableau unique, salariés groupés par poste à
 * gauche, une colonne par jour du 1er à la fin du mois. Chaque case : heures du jour (jour travaillé), « R » (repos),
 * code coloré pour une absence (« AM » arrêt maladie, « CP » congé payé…), « - » hors contrat. Légende en bas de page.
 * Polices standard de pdf-lib : caractères hors WinAnsi remplacés.
 */
import { logged } from "@/lib/fallback";
import { canDraw, drawText, pdfPen, textWidth } from "@/lib/documents/pdf-scripts";
import "@/lib/documents/pdf-rapide";
import { souffleur } from "@/lib/web/souffleur";
import { pdfCompose, pdfFallback } from "@/lib/documents/pdf-text";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import { payRule } from "./absence-rules";
import { embedPngSafe } from "@/lib/images/safe-image";

/** Style d'une case : travail, repos, hors contrat, ou un type d'absence (code de `ABSENCE_KINDS`). */
export type CellStyle = "work" | "rest" | "off" | string;
export interface MonthGridCell {
  text: string;
  style: CellStyle;
  /** Demi-journée : la moitié gauche prend ce style (absence), la case garde le texte (heures travaillées). */
  half?: CellStyle;
  /** Demi-journée d'absence sans travail : compte 0,5 jour dans les totaux (une journée entière compte 1). */
  halfDay?: boolean;
  /** Repas pris sur place ce jour-là (avantage en nature, v0.267) : point orange dans la case. */
  meals?: number;
}
export interface MonthGridRow {
  /** Salarié, équipe et minutes du mois : pour la vue Mois à l'écran, jamais imprimés. */ id?: string;
  team?: string;
  minutes?: number;
  /** Solde de la bande d'heures en fin de mois (« +6h »), si elle est activée. */ bank?: string;
  /** Repas pris sur place dans le mois (avantage en nature, v0.267). */ meals?: number;
  /** Acompte et saisie sur salaire du mois (« 300,00 € »), vides si aucun ; absents sans droit aux montants. */ acompte?: string;
  saisie?: string;
  /** Signature du mois (v0.323), absente si l'export n'a pas de colonne Signature. */ signature?: MonthGridSignature;
  name: string;
  /** Heures hebdomadaires du contrat (« 35h »), vide si inconnues. */ contract: string;
  cells: MonthGridCell[];
  hours: string;
  workedDays: number;
}
export interface MonthGridGroup {
  name: string;
  rows: MonthGridRow[];
}
/**
 * Signature du salarié pour le mois (v0.323) : dernière colonne de l'export et page « Signatures des salariés »
 * (preuve des présences signées, contrôle URSSAF). `label` : texte court de la case ; `periods` : périodes signées et date.
 */
export interface MonthGridSignature {
  status: "signe" | "partiel" | "a_resigner" | "non_signe" | "aucun";
  label: string;
  png?: Uint8Array | null;
  periods?: { label: string; signedAt: string }[];
}
export interface MonthGridDay {
  day: number;
  weekday: string;
  weekend: boolean;
  holiday: string | null;
}
export interface MonthGridInput {
  establishment: string;
  monthLabel: string;
  status: string;
  generatedAt: string;
  days: MonthGridDay[];
  groups: MonthGridGroup[];
  totalHours: string;
}

const hex = (h: string): RGB =>
  rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const NAVY = hex("#0C3974"),
  RED = hex("#C42F33"),
  INK = hex("#1C1C21"),
  MUTED = hex("#73737A"),
  BAND = hex("#F4F0E6"),
  WEEKEND = hex("#F7F5F0");

/** Code court et couleurs (fond, texte) de chaque type de case. Une absence inconnue prend le style « autre ». */
export const GRID_CODES: Record<string, { code: string; label: string; bg: string; fg: string }> = {
  work: { code: "7h30", label: "Jour travaillé : heures du jour", bg: "#FFFFFF", fg: "#1C1C21" },
  rest: { code: "R", label: "Repos hebdomadaire", bg: "#ECEAE4", fg: "#6B6B70" },
  off: { code: "-", label: "Hors contrat (avant l'embauche ou après la sortie)", bg: "#FFFFFF", fg: "#B4B4B8" },
  repos_hebdo: { code: "R", label: "Repos hebdomadaire", bg: "#ECEAE4", fg: "#6B6B70" },
  conge_paye: { code: "CP", label: "Congé payé", bg: "#D9EEDD", fg: "#1F6B3A" },
  maladie: { code: "AM", label: "Arrêt maladie", bg: "#F8D5D6", fg: "#A3242A" },
  accident_travail: { code: "AT", label: "Accident du travail", bg: "#F6D9C4", fg: "#9A4A12" },
  accident_trajet: { code: "ATJ", label: "Accident de trajet", bg: "#F6D9C4", fg: "#9A4A12" },
  recuperation: { code: "RC", label: "Repos compensateur", bg: "#DCE6F5", fg: "#0C3974" },
  repos_comp_nuit: { code: "RCN", label: "Repos compensateur de nuit", bg: "#DCE6F5", fg: "#0C3974" },
  recup_bande: { code: "RB", label: "Récupération bande d'heures", bg: "#DCE6F5", fg: "#0C3974" },
  recup_ferie: { code: "RF", label: "Récupération jour férié", bg: "#DCE6F5", fg: "#0C3974" },
  ferie: { code: "F", label: "Jour férié chômé", bg: "#F3E1F0", fg: "#7A2E6E" },
  formation: { code: "FO", label: "Formation", bg: "#FFF0C7", fg: "#7A5A00" },
  examen: { code: "EX", label: "Examen", bg: "#FFF0C7", fg: "#7A5A00" },
  visite_medicale: { code: "VM", label: "Visite médicale", bg: "#FFF0C7", fg: "#7A5A00" },
  evenement_familial: { code: "EF", label: "Évènement familial", bg: "#E6E0F3", fg: "#4B3A7A" },
  sans_solde: { code: "SS", label: "Congé sans solde", bg: "#E6E0F3", fg: "#4B3A7A" },
  absence_justifiee: { code: "AJ", label: "Absence justifiée", bg: "#E6E0F3", fg: "#4B3A7A" },
  absence_injustifiee: { code: "AI", label: "Absence injustifiée", bg: "#FBE3C8", fg: "#8A3B00" },
  indisponibilite: { code: "I", label: "Indisponibilité", bg: "#ECEAE4", fg: "#6B6B70" },
  chomage_partiel: { code: "CHP", label: "Chômage partiel", bg: "#E6E0F3", fg: "#4B3A7A" },
  conge_parental: { code: "CPA", label: "Congé parental", bg: "#E6E0F3", fg: "#4B3A7A" },
  conge_maternite: { code: "MAT", label: "Congé maternité", bg: "#E6E0F3", fg: "#4B3A7A" },
  conge_paternite: { code: "PAT", label: "Congé paternité", bg: "#E6E0F3", fg: "#4B3A7A" },
  conge_naissance: { code: "NAI", label: "Congé de naissance", bg: "#E6E0F3", fg: "#4B3A7A" },
  maladie_pro: { code: "MP", label: "Maladie professionnelle", bg: "#F6D9C4", fg: "#9A4A12" },
  temps_partiel_therapeutique: { code: "TPT", label: "Temps partiel thérapeutique", bg: "#F8D5D6", fg: "#A3242A" },
  conge_naissance_supp: { code: "CSN", label: "Congé supplémentaire de naissance", bg: "#E6E0F3", fg: "#4B3A7A" },
  conge_adoption: { code: "ADO", label: "Congé d'adoption", bg: "#E6E0F3", fg: "#4B3A7A" },
  enfant_malade: { code: "CEM", label: "Congé enfant malade", bg: "#E6E0F3", fg: "#4B3A7A" },
  presence_parentale: { code: "CPP", label: "Congé de présence parentale", bg: "#E6E0F3", fg: "#4B3A7A" },
  proche_aidant: { code: "CPAI", label: "Congé de proche aidant", bg: "#E6E0F3", fg: "#4B3A7A" },
  mise_a_pied: { code: "MAP", label: "Mise à pied", bg: "#FBE3C8", fg: "#8A3B00" },
  greve: { code: "GR", label: "Grève", bg: "#FBE3C8", fg: "#8A3B00" },
  noshow: { code: "NV", label: "Non venu (shift prévu, absence constatée)", bg: "#FBE3C8", fg: "#8A3B00" },
};
export const gridStyle = (s: CellStyle) =>
  GRID_CODES[s] ?? { code: "AU", label: "Autre absence", bg: "#E6E0F3", fg: "#4B3A7A" };

export function cleaner(font: PDFFont) {
  const charset = new Set(font.getCharacterSet());
  return (t: string) =>
    [...pdfCompose(t).replace(/[   ]/g, " ").replace(/[‘’]/g, "'").replace(/[«»]/g, '"').replace(/[–—−]/g, "-")]
      .map((c) => (charset.has(c.codePointAt(0)!) || canDraw(font, c) ? c : pdfFallback(c, charset)))
      .join("");
}
/** Découpe un texte en lignes d'au plus `width` points. */
function wrap(text: string, font: PDFFont, size: number, width: number) {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/)) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && textWidth(font, next, size) > width) {
      out.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}
export function fit(text: string, font: PDFFont, size: number, width: number) {
  if (textWidth(font, text, size) <= width) return text;
  let t = text;
  while (t.length > 1 && textWidth(font, `${t}...`, size) > width) t = t.slice(0, -1);
  return `${t}...`;
}

/** Totaux en jours par code (« R », « CP », « AM »…) d'une ligne ; une demi-journée compte 0,5. */
export function rowCounts(cells: MonthGridCell[]) {
  const out = new Map<string, number>();
  const add = (style: CellStyle, n: number) => {
    const c = gridStyle(style === "repos_hebdo" ? "rest" : style).code;
    out.set(c, (out.get(c) ?? 0) + n);
  };
  for (const c of cells) {
    if (c.half) add(c.half, 0.5);
    if (c.style !== "work" && c.style !== "off") add(c.style, c.halfDay ? 0.5 : 1);
  }
  return out;
}
/**
 * Colonnes de totaux toujours présentes à droite du tableau (v0.322, demande du porteur du 11/12) : repos, congés payés et
 * les arrêts et absences les plus courants, même à zéro, pour que la ou le comptable retrouve chaque mois les mêmes colonnes.
 */
export const ALWAYS_COUNTED = [
  "rest",
  "conge_paye",
  "maladie",
  "accident_travail",
  "accident_trajet",
  "maladie_pro",
  "conge_maternite",
  "conge_paternite",
  "sans_solde",
  "absence_injustifiee",
] as const;

/**
 * Ce que le PDF et l'Excel partagent : légende (styles présents et colonnes fixes), colonnes de totaux par code (les
 * colonnes fixes de `ALWAYS_COUNTED`, puis les autres codes présents dans le mois), totaux par ligne et pour l'équipe.
 */
export function gridSummary(p: MonthGridInput) {
  const allRows = p.groups.flatMap((g) => g.rows);
  const used = new Set<string>(["work", "rest", "conge_paye", "maladie"]);
  for (const r of allRows)
    for (const c of r.cells) {
      used.add(c.style === "repos_hebdo" ? "rest" : c.style);
      if (c.half) used.add(c.half);
    }
  const uniq = <T extends { code: string }>(a: T[]) => a.filter((v, i) => a.findIndex((x) => x.code === v.code) === i);
  const present = uniq([...used].map((s) => ({ key: s, ...gridStyle(s) })));
  const fixed = ALWAYS_COUNTED.map((s) => ({ key: s as string, ...gridStyle(s) }));
  const countCols = uniq([...fixed, ...present.filter((l) => l.key !== "work" && l.key !== "off")]);
  const legend = uniq([...present.filter((l) => l.key === "work" || l.key === "off"), ...countCols]);
  const counts = new Map(allRows.map((r) => [r, rowCounts(r.cells)]));
  const hasHalf = allRows.some((r) => r.cells.some((c) => c.half || c.halfDay));
  const hasBank = allRows.some((r) => r.bank !== undefined);
  const sum = (code: string) => allRows.reduce((n, r) => n + (counts.get(r)!.get(code) ?? 0), 0);
  const workedAll = allRows.reduce((n, r) => n + r.workedDays, 0);
  // v0.267 : colonnes Repas AN (si au moins un repas), Acompte et Saisie (si au moins un montant dans le mois).
  const hasMeals = allRows.some((r) => (r.meals ?? 0) > 0);
  const mealsAll = allRows.reduce((n, r) => n + (r.meals ?? 0), 0);
  const hasAdvance = allRows.some((r) => !!r.acompte),
    hasSeizure = allRows.some((r) => !!r.saisie);
  const hasSignature = allRows.some((r) => !!r.signature);
  // v0.264 : règle de paie de chaque code présent dans le mois (absences et repos), pour la ou le comptable.
  const rules = present
    .filter((l) => l.key !== "work" && l.key !== "off")
    .map((l) => ({ ...l, rule: payRule(l.key), days: sum(l.code) }));
  // Lignes « paie » des règles (v0.267) : repas, acompte, saisie ; la colonne Jours donne le nombre de repas ou rien.
  const PAY = { bg: "#FFF6E8", fg: "#7A4B00" };
  if (hasMeals)
    rules.push({
      key: "repas_an",
      code: "AN",
      label: "Repas pris sur place",
      ...PAY,
      rule: payRule("repas_an"),
      days: mealsAll,
    });
  if (hasAdvance)
    rules.push({ key: "acompte", code: "ACP", label: "Acompte", ...PAY, rule: payRule("acompte"), days: 0 });
  if (hasSeizure)
    rules.push({ key: "saisie", code: "SAS", label: "Saisie sur salaire", ...PAY, rule: payRule("saisie"), days: 0 });
  return {
    allRows,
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
  };
}

/** Couleur du texte de la case Signature. */
export const SIGNATURE_TONE: Record<MonthGridSignature["status"], string> = {
  signe: "#1F6B3A",
  partiel: "#9A4A12",
  a_resigner: "#9A4A12",
  non_signe: "#A3242A",
  aucun: "#B4B4B8",
};
export const fmtCount = (n: number) => (n ? String(n).replace(".", ",") : "");

export async function renderMonthPlanningPdf(p: MonthGridInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Planning ${p.monthLabel} · ${p.establishment}`);
  doc.setAuthor("ALTAIR");
  const reg = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  await pdfPen(doc, p, reg, bold);
  const clean = cleaner(reg);
  const W = 841.89,
    H = 595.28,
    M = 18;
  const GRID = hex("#C9C3B8"),
    WEEK = hex("#8A8478");
  const put = (
    pg: PDFPage,
    t: string,
    x: number,
    y: number,
    o: { size?: number; font?: PDFFont; color?: RGB; width?: number; align?: "left" | "center" | "right" } = {},
  ) => {
    const size = o.size ?? 8,
      font = o.font ?? reg;
    let s = clean(t);
    if (o.width) s = fit(s, font, size, o.width);
    const w = textWidth(font, s, size);
    const dx = o.width && o.align === "center" ? (o.width - w) / 2 : o.width && o.align === "right" ? o.width - w : 0;
    drawText(pg, s, { x: x + dx, y, size, font, color: o.color ?? INK });
  };

  const {
    allRows,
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
  } = gridSummary(p);
  // v0.323 : signatures tracées des salariés (PNG), intégrées une seule fois chacune.
  const sigImages = new Map<MonthGridRow, Awaited<ReturnType<PDFDocument["embedPng"]>>>();
  for (const r of allRows)
    if (r.signature?.png) {
      try {
        sigImages.set(r, await embedPngSafe(doc, r.signature.png));
      } catch (e) {
        logged("signature absente du planning du mois", null)(e); // image illisible : texte seul
      }
    }
  const sigPages = hasSignature ? 1 : 0;
  const legendRows = Math.ceil(legend.length / 4) + (hasHalf ? 1 : 0);
  const legendH = 24 + legendRows * 13 + 22;

  const nameW = 128,
    contractW = 28,
    hoursW = 42,
    daysW = 22,
    bankW = hasBank ? 34 : 0;
  const mealW = hasMeals ? 24 : 0,
    advW = hasAdvance ? 44 : 0,
    seizW = hasSeizure ? 44 : 0,
    sigW = hasSignature ? 46 : 0,
    payW = mealW + advW + seizW;
  // v0.322 : colonnes de totaux plus étroites quand elles sont nombreuses, pour garder des cases de jour lisibles (13 pt).
  const cntW = Math.min(
    19,
    Math.max(
      12,
      (W - 2 * M - nameW - hoursW - daysW - bankW - payW - sigW - 13 * p.days.length) / Math.max(1, countCols.length),
    ),
  );
  const cellW = (W - 2 * M - nameW - hoursW - daysW - bankW - payW - sigW - countCols.length * cntW) / p.days.length;
  const rowH = 15,
    headH = 24;
  const xDay = (i: number) => M + nameW + i * cellW;
  const xHours = M + nameW + p.days.length * cellW,
    xDays = xHours + hoursW,
    xBank = xDays + daysW;
  const xMeal = xBank + bankW,
    xAdv = xMeal + mealW,
    xSeiz = xAdv + advW,
    xCnt = (k: number) => xBank + bankW + payW + k * cntW;
  const xSig = W - M - sigW;
  const ORANGE = hex("#E0A100"),
    PAYC = hex("#7A4B00");

  type Line = { band: string } | { row: MonthGridRow } | { total: true };
  const lines: Line[] = [
    ...p.groups.flatMap((g) => [{ band: g.name }, ...g.rows.map((row) => ({ row }))]),
    { total: true },
  ];
  const top = H - M - 56,
    perPage = Math.max(5, Math.floor((top - headH - M - legendH - 14) / rowH));
  const chunks: Line[][] = [];
  for (let i = 0; i < lines.length; i += perPage) chunks.push(lines.slice(i, i + perPage));

  const souffler = souffleur();
  for (const [pi, chunk] of chunks.entries()) {
    const pg = doc.addPage([W, H]);
    pg.drawRectangle({ x: M, y: H - M - 4, width: 22, height: 4, color: NAVY });
    pg.drawRectangle({ x: M + 22, y: H - M - 4, width: 8, height: 4, color: RED });
    put(pg, `Planning ${p.monthLabel}`, M, H - M - 24, { size: 16, font: bold });
    put(pg, p.establishment, M, H - M - 39, { size: 9, color: MUTED, width: 300 });
    put(pg, p.status, W - M - 380, H - M - 24, { size: 8.5, color: MUTED, width: 380, align: "right" });
    put(pg, `Total des heures du mois : ${p.totalHours}`, W - M - 380, H - M - 39, {
      size: 9,
      font: bold,
      color: NAVY,
      width: 380,
      align: "right",
    });

    // En-tête du tableau.
    let y = top;
    put(pg, "Salarié", M + 4, y - 15, { size: 8, font: bold, color: MUTED });
    put(pg, "Contrat", M + nameW - contractW, y - 10, {
      size: 6.5,
      font: bold,
      color: MUTED,
      width: contractW - 2,
      align: "right",
    });
    put(pg, "h/sem", M + nameW - contractW, y - 19, { size: 6.5, color: MUTED, width: contractW - 2, align: "right" });
    p.days.forEach((d, i) => {
      if (d.weekend || d.holiday)
        pg.drawRectangle({ x: xDay(i), y: y - headH, width: cellW, height: headH, color: WEEKEND });
      put(pg, d.weekday, xDay(i), y - 9, {
        size: 6.5,
        color: d.holiday ? RED : d.weekend ? INK : MUTED,
        width: cellW,
        align: "center",
      });
      put(pg, String(d.day), xDay(i), y - 19, {
        size: 8,
        font: bold,
        color: d.holiday ? RED : INK,
        width: cellW,
        align: "center",
      });
    });
    pg.drawRectangle({ x: xHours, y: y - headH, width: W - M - xHours, height: headH, color: BAND });
    put(pg, "Heures", xHours, y - 15, { size: 7, font: bold, color: NAVY, width: hoursW, align: "center" });
    put(pg, "Jours", xDays, y - 10, { size: 6.5, font: bold, color: NAVY, width: daysW, align: "center" });
    put(pg, "trav.", xDays, y - 19, { size: 6.5, font: bold, color: NAVY, width: daysW, align: "center" });
    if (hasBank) {
      put(pg, "Bande", xBank, y - 10, { size: 6.5, font: bold, color: NAVY, width: bankW, align: "center" });
      put(pg, "d'heures", xBank, y - 19, { size: 6, font: bold, color: NAVY, width: bankW, align: "center" });
    }
    const head2 = (a: string, b: string, x: number, w: number) => {
      put(pg, a, x, y - 10, { size: 6.5, font: bold, color: PAYC, width: w, align: "center" });
      put(pg, b, x, y - 19, { size: 6, font: bold, color: PAYC, width: w, align: "center" });
    };
    if (hasMeals) head2("Repas", "AN", xMeal, mealW);
    if (hasAdvance) head2("Acompte", "", xAdv, advW);
    if (hasSeizure) head2("Saisie sur", "salaire", xSeiz, seizW);
    if (hasSignature) head2("Signature", "salarié", xSig, sigW);
    countCols.forEach((c, k) => {
      pg.drawRectangle({ x: xCnt(k) + 2, y: y - 18, width: cntW - 4, height: 11, color: hex(c.bg) });
      put(pg, c.code, xCnt(k), y - 15, {
        size: c.code.length > 2 ? (cntW < 15 ? 4.8 : 5.5) : 6.5,
        font: bold,
        color: hex(c.fg),
        width: cntW,
        align: "center",
      });
    });
    const tableTop = y;
    y -= headH;
    pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: NAVY });

    for (const line of chunk) {
      await souffler();
      if ("band" in line) {
        pg.drawRectangle({ x: M, y: y - rowH, width: W - 2 * M, height: rowH, color: BAND });
        put(pg, line.band.toUpperCase(), M + 4, y - rowH + 4.5, {
          size: 7,
          font: bold,
          color: NAVY,
          width: W - 2 * M - 8,
        });
        y -= rowH;
        pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: GRID });
        continue;
      }
      if ("total" in line) {
        y -= 2;
        pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: NAVY });
        pg.drawRectangle({ x: M, y: y - rowH, width: W - 2 * M, height: rowH, color: BAND });
        put(pg, "TOTAL", M + 4, y - rowH + 4.5, { size: 7.5, font: bold, color: NAVY });
        put(pg, p.totalHours, xHours, y - rowH + 4.5, {
          size: 7.5,
          font: bold,
          color: NAVY,
          width: hoursW - 3,
          align: "right",
        });
        put(pg, String(workedAll), xDays, y - rowH + 4.5, {
          size: 7.5,
          font: bold,
          color: NAVY,
          width: daysW,
          align: "center",
        });
        if (hasMeals)
          put(pg, String(mealsAll), xMeal, y - rowH + 4.5, {
            size: 7.5,
            font: bold,
            color: NAVY,
            width: mealW,
            align: "center",
          });
        countCols.forEach((c, k) =>
          put(pg, fmtCount(sum(c.code)), xCnt(k), y - rowH + 4.5, {
            size: 7.5,
            font: bold,
            color: NAVY,
            width: cntW,
            align: "center",
          }),
        );
        y -= rowH;
        continue;
      }
      const r = line.row;
      put(pg, r.name, M + 4, y - rowH + 4.5, { size: 8, width: nameW - contractW - 6 });
      put(pg, r.contract || "-", M + nameW - contractW, y - rowH + 4.5, {
        size: 7.5,
        color: r.contract ? INK : MUTED,
        width: contractW - 3,
        align: "right",
      });
      r.cells.forEach((c, i) => {
        const st = gridStyle(c.style),
          d = p.days[i]!;
        const x = xDay(i) + 0.8,
          w = cellW - 1.6,
          h = rowH - 1.6,
          yb = y - rowH + 0.8;
        const bg = (c.style === "work" || c.style === "off") && (d.weekend || d.holiday) ? "#F7F5F0" : st.bg;
        pg.drawRectangle({ x, y: yb, width: w, height: h, color: hex(bg) });
        if (c.half) pg.drawRectangle({ x, y: yb, width: w / 2, height: h, color: hex(gridStyle(c.half).bg) });
        if (c.halfDay) pg.drawRectangle({ x: x + w / 2, y: yb, width: w / 2, height: h, color: hex("#FFFFFF") });
        const fg = c.half && c.style === "work" ? INK : hex(st.fg);
        const tf = c.style === "work" ? reg : bold;
        let ts = c.text.length > 3 ? 5.8 : 7;
        while (ts > 4.2 && textWidth(tf, clean(c.text), ts) > cellW - 1) ts -= 0.2;
        put(pg, c.text, xDay(i), y - rowH + 4.6, {
          size: ts,
          font: c.style === "work" ? reg : bold,
          color: fg,
          width: cellW,
          align: "center",
        });
        if (c.meals) pg.drawCircle({ x: x + w - 2.2, y: yb + h - 2.2, size: 1.7, color: ORANGE });
      });
      put(pg, r.hours, xHours, y - rowH + 4.5, { size: 7.5, font: bold, width: hoursW - 3, align: "right" });
      put(pg, String(r.workedDays), xDays, y - rowH + 4.5, { size: 7.5, width: daysW, align: "center" });
      if (hasBank)
        put(pg, r.bank ?? "", xBank, y - rowH + 4.5, {
          size: 7,
          font: bold,
          color: r.bank?.startsWith("+") ? hex("#9A4A12") : r.bank?.startsWith("-") ? hex("#A3242A") : hex("#1F6B3A"),
          width: bankW,
          align: "center",
        });
      if (hasMeals)
        put(pg, r.meals ? String(r.meals) : "", xMeal, y - rowH + 4.5, {
          size: 7.5,
          font: bold,
          color: PAYC,
          width: mealW,
          align: "center",
        });
      if (hasAdvance)
        put(pg, r.acompte ?? "", xAdv, y - rowH + 4.5, {
          size: 6.5,
          font: bold,
          color: PAYC,
          width: advW - 3,
          align: "right",
        });
      if (hasSeizure)
        put(pg, r.saisie ?? "", xSeiz, y - rowH + 4.5, {
          size: 6.5,
          font: bold,
          color: PAYC,
          width: seizW - 3,
          align: "right",
        });
      const rc = counts.get(r)!;
      countCols.forEach((c, k) =>
        put(pg, fmtCount(rc.get(c.code) ?? 0), xCnt(k), y - rowH + 4.5, {
          size: 7.5,
          font: bold,
          color: hex(c.fg),
          width: cntW,
          align: "center",
        }),
      );
      if (r.signature) {
        const img = r.signature.status === "signe" ? sigImages.get(r) : undefined;
        if (img) {
          const k = Math.min((sigW - 4) / img.width, (rowH - 2) / img.height);
          pg.drawImage(img, {
            x: xSig + (sigW - img.width * k) / 2,
            y: y - rowH + (rowH - img.height * k) / 2,
            width: img.width * k,
            height: img.height * k,
          });
        } else
          put(pg, r.signature.label, xSig, y - rowH + 4.8, {
            size: 5.8,
            font: bold,
            color: hex(SIGNATURE_TONE[r.signature.status]),
            width: sigW,
            align: "center",
          });
      }
      y -= rowH;
      pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: GRID });
    }
    // Quadrillage : un trait par jour, trait plus marqué après chaque dimanche, cadre des colonnes de totaux.
    p.days.forEach((d, i) => {
      const sunday = d.weekday === "D" && i < p.days.length - 1;
      pg.drawLine({ start: { x: xDay(i), y: tableTop }, end: { x: xDay(i), y }, thickness: 0.4, color: GRID });
      if (sunday)
        pg.drawLine({ start: { x: xDay(i + 1), y: tableTop }, end: { x: xDay(i + 1), y }, thickness: 1, color: WEEK });
    });
    for (const x of [
      xHours,
      xDays,
      ...(hasBank ? [xBank] : []),
      ...(hasMeals ? [xMeal] : []),
      ...(hasAdvance ? [xAdv] : []),
      ...(hasSeizure ? [xSeiz] : []),
      ...countCols.map((_, k) => xCnt(k)),
      ...(hasSignature ? [xSig] : []),
      W - M,
    ])
      pg.drawLine({
        start: { x, y: tableTop },
        end: { x, y },
        thickness: x === xHours ? 1 : 0.4,
        color: x === xHours ? NAVY : GRID,
      });
    pg.drawLine({ start: { x: M, y: tableTop }, end: { x: M, y }, thickness: 0.4, color: GRID });
    pg.drawLine({ start: { x: M, y: tableTop }, end: { x: W - M, y: tableTop }, thickness: 0.4, color: GRID });
    pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: NAVY });

    // Légende.
    let ly = M + legendH - 12;
    put(pg, "Légende", M, ly, { size: 8.5, font: bold, color: NAVY });
    ly -= 15;
    const colW = (W - 2 * M) / 4;
    legend.forEach((l, i) => {
      const x = M + (i % 4) * colW,
        yy = ly - Math.floor(i / 4) * 13;
      pg.drawRectangle({ x, y: yy - 3, width: 22, height: 11, color: hex(l.bg), borderColor: GRID, borderWidth: 0.4 });
      put(pg, l.code, x, yy, {
        size: l.code.length > 3 ? 6 : 7,
        font: l.key === "work" ? reg : bold,
        color: hex(l.fg),
        width: 22,
        align: "center",
      });
      put(pg, l.label, x + 27, yy, { size: 7.5, width: colW - 32 });
    });
    if (hasHalf) {
      const yy = ly - Math.ceil(legend.length / 4) * 13;
      pg.drawRectangle({
        x: M,
        y: yy - 3,
        width: 22,
        height: 11,
        color: hex("#FFFFFF"),
        borderColor: GRID,
        borderWidth: 0.4,
      });
      pg.drawRectangle({ x: M, y: yy - 3, width: 11, height: 11, color: hex(GRID_CODES.maladie!.bg) });
      put(pg, "4h", M, yy, { size: 7, color: INK, width: 22, align: "center" });
      put(
        pg,
        "Demi-journée : la moitié colorée indique l'absence (comptée 0,5 jour dans les totaux), le chiffre les heures travaillées ce jour-là",
        M + 27,
        yy,
        { size: 7.5, width: W - 2 * M - 32 },
      );
    }
    put(
      pg,
      `Heures : validées, sinon pointées, sinon planifiées (pauses déduites). Colonnes de droite : nombre de jours par type dans le mois${hasBank ? " ; Bande d'heures : solde du compteur en fin de mois" : ""}. Document de gestion établi à partir du planning, pour préparer la paie.`,
      M,
      M,
      { size: 6.5, color: MUTED, width: W - 2 * M - 150 },
    );
    put(pg, `ALTAIR · ${p.generatedAt} · ${pi + 1}/${chunks.length + 1 + sigPages}`, W - M - 150, M, {
      size: 6.5,
      color: MUTED,
      width: 150,
      align: "right",
    });
  }

  // v0.323 : page « Signatures des salariés », preuve des présences signées (contrôle URSSAF).
  if (hasSignature) {
    let sp = doc.addPage([W, H]);
    const sigHeader = (title: string) => {
      sp.drawRectangle({ x: M, y: H - M - 4, width: 22, height: 4, color: NAVY });
      sp.drawRectangle({ x: M + 22, y: H - M - 4, width: 8, height: 4, color: RED });
      put(sp, title, M, H - M - 24, { size: 16, font: bold });
      put(sp, `${p.establishment} · ${p.monthLabel}`, M, H - M - 39, { size: 9, color: MUTED, width: 400 });
    };
    sigHeader("Signatures des salariés");
    const nW = 170,
      stW = 120,
      imgW = 120,
      perX = M + nW + stW,
      perW = W - M - imgW - perX - 10;
    let sy = H - M - 62;
    put(sp, "Salarié", M, sy, { size: 7.5, font: bold, color: MUTED });
    put(sp, "Horaires du mois", M + nW, sy, { size: 7.5, font: bold, color: MUTED });
    put(sp, "Périodes signées (date et heure de la signature)", perX, sy, { size: 7.5, font: bold, color: MUTED });
    put(sp, "Signature", W - M - imgW, sy, { size: 7.5, font: bold, color: MUTED, width: imgW, align: "center" });
    sy -= 6;
    sp.drawLine({ start: { x: M, y: sy }, end: { x: W - M, y: sy }, thickness: 1, color: NAVY });
    for (const r of allRows) {
      await souffler();
      const sg = r.signature;
      if (!sg) continue;
      const per = (sg.periods ?? []).map((x) => `${x.label} : ${x.signedAt}`);
      const h = Math.max(34, per.length * 10 + 10);
      if (sy - h < M + 30) {
        sp = doc.addPage([W, H]);
        sigHeader("Signatures des salariés (suite)");
        sy = H - M - 62;
      }
      put(sp, r.name, M, sy - 13, { size: 8.5, font: bold, width: nW - 8 });
      const full = {
        signe: "Signés en entier",
        partiel: "Signés en partie",
        a_resigner: "Modifiés après signature",
        non_signe: "Non signés",
        aucun: "Aucune journée au planning",
      }[sg.status];
      put(sp, full, M + nW, sy - 13, { size: 8, font: bold, color: hex(SIGNATURE_TONE[sg.status]), width: stW - 8 });
      if (sg.status === "partiel") put(sp, sg.label, M + nW, sy - 24, { size: 7, color: MUTED, width: stW - 8 });
      per.forEach((t, i) => put(sp, t, perX, sy - 13 - i * 10, { size: 7.5, width: perW }));
      if (!per.length) put(sp, "-", perX, sy - 13, { size: 7.5, color: MUTED });
      const img = sigImages.get(r);
      if (img && sg.status !== "aucun") {
        const k = Math.min((imgW - 8) / img.width, (h - 8) / img.height);
        sp.drawImage(img, {
          x: W - M - imgW + (imgW - img.width * k) / 2,
          y: sy - h + (h - img.height * k) / 2,
          width: img.width * k,
          height: img.height * k,
        });
      }
      sy -= h;
      sp.drawLine({ start: { x: M, y: sy }, end: { x: W - M, y: sy }, thickness: 0.4, color: GRID });
    }
    put(
      sp,
      "Signature tracée par le salarié dans Mon planning. Preuve complète (compte, date, IP, appareil, empreinte des horaires) dans ALTAIR. Planning modifié : à re-signer.",
      M,
      M,
      { size: 6.5, color: MUTED, width: W - 2 * M - 150 },
    );
    put(sp, `ALTAIR · ${p.generatedAt}`, W - M - 150, M, { size: 6.5, color: MUTED, width: 150, align: "right" });
  }

  // Dernière page : règles de paie des codes présents dans le mois (v0.264).
  let pg = doc.addPage([W, H]);
  const ruleHeader = (title: string) => {
    pg.drawRectangle({ x: M, y: H - M - 4, width: 22, height: 4, color: NAVY });
    pg.drawRectangle({ x: M + 22, y: H - M - 4, width: 8, height: 4, color: RED });
    put(pg, title, M, H - M - 24, { size: 16, font: bold });
    put(pg, `${p.establishment} · ${p.monthLabel}`, M, H - M - 39, { size: 9, color: MUTED, width: 400 });
  };
  ruleHeader("Règles de paie des absences du mois");
  const codeW = 34,
    labelW = 150,
    daysColW = 40,
    textX = M + codeW + labelW + daysColW + 12,
    textW = W - M - textX;
  let ry = H - M - 62;
  put(pg, "Code", M, ry, { size: 7.5, font: bold, color: MUTED });
  put(pg, "Type", M + codeW + 6, ry, { size: 7.5, font: bold, color: MUTED });
  put(pg, "Jours", M + codeW + labelW, ry, { size: 7.5, font: bold, color: MUTED, width: daysColW, align: "center" });
  put(pg, "Règle à appliquer en paie", textX, ry, { size: 7.5, font: bold, color: MUTED });
  ry -= 6;
  pg.drawLine({ start: { x: M, y: ry }, end: { x: W - M, y: ry }, thickness: 1, color: NAVY });
  for (const l of rules) {
    const lines = wrap(clean(l.rule), reg, 8, textW);
    const h = Math.max(16, lines.length * 10.5 + 6);
    if (ry - h < M + 30) {
      pg = doc.addPage([W, H]);
      ruleHeader("Règles de paie (suite)");
      ry = H - M - 62;
    }
    pg.drawRectangle({
      x: M,
      y: ry - 14,
      width: codeW - 6,
      height: 11,
      color: hex(l.bg),
      borderColor: GRID,
      borderWidth: 0.4,
    });
    put(pg, l.code, M, ry - 11, {
      size: l.code.length > 3 ? 6 : 7,
      font: bold,
      color: hex(l.fg),
      width: codeW - 6,
      align: "center",
    });
    put(pg, l.label, M + codeW + 6, ry - 11, { size: 8, font: bold, width: labelW - 12 });
    put(pg, fmtCount(l.days) || "-", M + codeW + labelW, ry - 11, { size: 8, width: daysColW, align: "center" });
    lines.forEach((t, i) => put(pg, t, textX, ry - 11 - i * 10.5, { size: 8 }));
    ry -= h;
    pg.drawLine({ start: { x: M, y: ry }, end: { x: W - M, y: ry }, thickness: 0.4, color: GRID });
  }
  put(
    pg,
    "Repères du droit du travail et de la CCN HCR (vérifiés le 08/12/2026) : le gestionnaire de paie confirme le traitement exact selon l'ancienneté, la prévoyance et les accords de l'entreprise.",
    M,
    M,
    { size: 6.5, color: MUTED, width: W - 2 * M - 150 },
  );
  put(pg, `ALTAIR · ${p.generatedAt}`, W - M - 150, M, { size: 6.5, color: MUTED, width: 150, align: "right" });
  return doc.save({ objectsPerTick: 20 });
}
