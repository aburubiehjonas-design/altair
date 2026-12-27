/** Pages du tableau du planning du mois en PDF : titre, colonnes, lignes, quadrillage, légende. */
import { souffleur } from "@/lib/web/souffleur";
import type { PDFPage } from "pdf-lib";
import { BAND, GRID, hex, INK, M, MUTED, NAVY, type Plume, RED, WEEK, WEEKEND } from "./planning-month-dessin";
import { GRID_CODES, type MonthGridRow } from "./planning-month-grille";
import type { Grille } from "./planning-month-mesures";
import { ligneBandeau, ligneSalarie, ligneTotal } from "./planning-month-lignes";

const PAYC = hex("#7A4B00");

/** Titre du mois, établissement, état du planning et total des heures. */
function titre(d: Plume, g: Grille, pg: PDFPage) {
  const { W, H } = g;
  const { p, bold, put } = d;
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
}

/** Première ligne du tableau : jours du mois et intitulés des colonnes. */
function colonnes(d: Plume, g: Grille, pg: PDFPage, y: number) {
  const { p, bold, put } = d;
  const {
    W,
    countCols,
    hasBank,
    hasMeals,
    hasAdvance,
    hasSeizure,
    hasSignature,
    nameW,
    contractW,
    hoursW,
    daysW,
    bankW,
    mealW,
    advW,
    seizW,
    sigW,
    cntW,
    cellW,
    headH,
    xDay,
    xHours,
    xDays,
    xBank,
    xMeal,
    xAdv,
    xSeiz,
    xCnt,
    xSig,
  } = g;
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
}

/** Traits du tableau, une fois toutes les lignes posées. */
function quadrillage(d: Plume, g: Grille, pg: PDFPage, tableTop: number, y: number) {
  const { p } = d;
  const {
    W,
    countCols,
    hasBank,
    hasMeals,
    hasAdvance,
    hasSeizure,
    hasSignature,
    xDay,
    xHours,
    xDays,
    xBank,
    xMeal,
    xAdv,
    xSeiz,
    xCnt,
    xSig,
  } = g;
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
}

/** Légende des codes présents dans le mois. */
function legende(d: Plume, g: Grille, pg: PDFPage) {
  const { reg, bold, put } = d;
  const { W, legend, hasHalf, legendH } = g;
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
}

/** Bas de page : d'où viennent les heures, date et numéro de page. */
function piedDePage(d: Plume, g: Grille, pg: PDFPage, numero: number, total: number) {
  const { p, put } = d;
  const { W, hasBank } = g;
  put(
    pg,
    `Heures : validées, sinon pointées, sinon planifiées (pauses déduites). Colonnes de droite : nombre de jours par type dans le mois${hasBank ? " ; Bande d'heures : solde du compteur en fin de mois" : ""}. Document de gestion établi à partir du planning, pour préparer la paie.`,
    M,
    M,
    { size: 6.5, color: MUTED, width: W - 2 * M - 150 },
  );
  put(pg, `ALTAIR · ${p.generatedAt} · ${numero}/${total}`, W - M - 150, M, {
    size: 6.5,
    color: MUTED,
    width: 150,
    align: "right",
  });
}

/** Toutes les pages du tableau : autant de lignes que la page en accepte, légende comprise. */
export async function pagesDuTableau(d: Plume, g: Grille) {
  const { p, doc } = d;
  const { W, H, sigPages, legendH, rowH, headH } = g;
  type Line = { band: string } | { row: MonthGridRow } | { total: true };
  const lines: Line[] = [
    ...p.groups.flatMap((g) => [{ band: g.name }, ...g.rows.map((row) => ({ row }))]),
    { total: true },
  ];
  const top = H - M - 56,
    perPage = Math.max(5, Math.floor((top - headH - M - legendH - 14) / rowH));
  const chunks: Line[][] = [];
  for (let i = 0; i < lines.length; i += perPage) chunks.push(lines.slice(i, i + perPage));

  const total = chunks.length + 1 + sigPages;
  const souffler = souffleur();
  for (const [pi, chunk] of chunks.entries()) {
    const pg = doc.addPage([W, H]);
    titre(d, g, pg);
    colonnes(d, g, pg, top);
    let y = top - headH;
    pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: NAVY });

    for (const line of chunk) {
      await souffler();
      if ("band" in line) y = ligneBandeau(d, g, pg, line.band, y);
      else if ("total" in line) y = ligneTotal(d, g, pg, y);
      else y = ligneSalarie(d, g, pg, line.row, y);
    }
    quadrillage(d, g, pg, top, y);
    legende(d, g, pg);
    piedDePage(d, g, pg, pi + 1, total);
  }
}
