/** Lignes du planning du mois en PDF : bandeau du poste, salarié, total. */
import { textWidth } from "@/lib/documents/pdf-scripts";
import type { PDFPage } from "pdf-lib";
import { BAND, GRID, hex, INK, M, MUTED, NAVY, type Plume } from "./planning-month-dessin";
import { fmtCount, gridStyle, type MonthGridRow, SIGNATURE_TONE } from "./planning-month-grille";
import type { Grille } from "./planning-month-mesures";

const ORANGE = hex("#E0A100"),
  PAYC = hex("#7A4B00");

/** « 21,5 » : virgule française. */
const joursTravailles = (n: number) => String(n).replace(".", ",");

/** Bandeau d'un poste ; rend la hauteur de la ligne suivante. */
export function ligneBandeau(d: Plume, g: Grille, pg: PDFPage, nom: string, haut: number): number {
  const { bold, put } = d;
  const { W, rowH } = g;
  let y = haut;
  pg.drawRectangle({ x: M, y: y - rowH, width: W - 2 * M, height: rowH, color: BAND });
  put(pg, nom.toUpperCase(), M + 4, y - rowH + 4.5, {
    size: 7,
    font: bold,
    color: NAVY,
    width: W - 2 * M - 8,
  });
  y -= rowH;
  pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: GRID });
  return y;
}

/** Total de l'équipe ; rend la hauteur de la ligne suivante. */
export function ligneTotal(d: Plume, g: Grille, pg: PDFPage, haut: number): number {
  const { p, bold, clean, put } = d;
  const {
    W,
    countCols,
    sum,
    workedAll,
    hasMeals,
    mealsAll,
    hoursW,
    daysW,
    mealW,
    cntW,
    rowH,
    xHours,
    xDays,
    xMeal,
    xCnt,
  } = g;
  // Un total trop large pour sa colonne s'écrit plus petit : « 1043 » devenait « 10... » (C02-319).
  const taille = (t: string, width: number) => Math.min(7.5, (7.5 * (width - 1)) / textWidth(bold, clean(t), 7.5));
  let y = haut;
  y -= 2;
  pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: NAVY });
  pg.drawRectangle({ x: M, y: y - rowH, width: W - 2 * M, height: rowH, color: BAND });
  put(pg, "TOTAL", M + 4, y - rowH + 4.5, { size: 7.5, font: bold, color: NAVY });
  put(pg, p.totalHours, xHours, y - rowH + 4.5, {
    size: taille(p.totalHours, hoursW - 3),
    font: bold,
    color: NAVY,
    width: hoursW - 3,
    align: "right",
  });
  put(pg, joursTravailles(workedAll), xDays, y - rowH + 4.5, {
    size: taille(joursTravailles(workedAll), daysW),
    font: bold,
    color: NAVY,
    width: daysW,
    align: "center",
  });
  if (hasMeals)
    put(pg, String(mealsAll), xMeal, y - rowH + 4.5, {
      size: taille(String(mealsAll), mealW),
      font: bold,
      color: NAVY,
      width: mealW,
      align: "center",
    });
  countCols.forEach((c, k) =>
    put(pg, fmtCount(sum(c.code)), xCnt(k), y - rowH + 4.5, {
      size: taille(fmtCount(sum(c.code)), cntW),
      font: bold,
      color: NAVY,
      width: cntW,
      align: "center",
    }),
  );
  y -= rowH;
  return y;
}

/** Une case par jour : heures, repos ou absence, demi-journée, point orange pour un repas pris sur place. */
function cases(d: Plume, g: Grille, pg: PDFPage, r: MonthGridRow, y: number) {
  const { p, reg, bold, clean, put } = d;
  const { cellW, rowH, xDay } = g;
  r.cells.forEach((c, i) => {
    const st = gridStyle(c.style),
      d = p.days[i]!;
    const x = xDay(i) + 0.8,
      w = cellW - 1.6,
      h = rowH - 1.6,
      yb = y - rowH + 0.8;
    const bg = (c.style === "work" || c.style === "off") && (d.weekend || d.holiday) ? "#F7F5F0" : st.bg;
    pg.drawRectangle({ x, y: yb, width: w, height: h, color: hex(bg) });
    if (c.half && c.halfDay) {
      // Deux motifs le même jour : le matin en haut, l'après-midi en bas, chacun avec son code en entier (C02-278).
      const pm = gridStyle(c.half);
      pg.drawRectangle({ x, y: yb, width: w, height: h / 2, color: hex(pm.bg) });
      for (const [half, base] of [
        [st, yb + h / 2 + 1.4],
        [pm, yb + 1.4],
      ] as const) {
        let size = 5.6;
        while (size > 3.6 && textWidth(bold, half.code, size) > cellW - 1) size -= 0.2;
        put(pg, half.code, xDay(i), base, { size, font: bold, color: hex(half.fg), width: cellW, align: "center" });
      }
      return;
    }
    if (c.half) pg.drawRectangle({ x, y: yb, width: w / 2, height: h, color: hex(gridStyle(c.half).bg) });
    if (c.halfDay) pg.drawRectangle({ x: x + w / 2, y: yb, width: w / 2, height: h, color: hex("#FFFFFF") });
    const fg = c.half ? INK : hex(st.fg);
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
}

/** Colonnes de droite d'un salarié : heures, jours, bande d'heures, repas, acompte, saisie, jours par code. */
function totauxDuSalarie(d: Plume, g: Grille, pg: PDFPage, r: MonthGridRow, y: number) {
  const { bold, put } = d;
  const {
    countCols,
    counts,
    hasBank,
    hasMeals,
    hasAdvance,
    hasSeizure,
    hoursW,
    daysW,
    bankW,
    mealW,
    advW,
    seizW,
    cntW,
    rowH,
    xHours,
    xDays,
    xBank,
    xMeal,
    xAdv,
    xSeiz,
    xCnt,
  } = g;
  put(pg, r.hours, xHours, y - rowH + 4.5, { size: 7.5, font: bold, width: hoursW - 3, align: "right" });
  put(pg, joursTravailles(r.workedDays), xDays, y - rowH + 4.5, { size: 7.5, width: daysW, align: "center" });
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
}

/** Signature tracée si le mois est signé en entier, sinon l'état de la signature en toutes lettres. */
function caseSignature(d: Plume, g: Grille, pg: PDFPage, r: MonthGridRow, y: number) {
  const { bold, put } = d;
  const { sigImages, sigW, rowH, xSig } = g;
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
}

/** Ligne d'un salarié ; rend la hauteur de la ligne suivante. */
export function ligneSalarie(d: Plume, g: Grille, pg: PDFPage, r: MonthGridRow, haut: number): number {
  const { put } = d;
  const { W, nameW, contractW, rowH } = g;
  let y = haut;
  put(pg, r.name, M + 4, y - rowH + 4.5, { size: 8, width: nameW - contractW - 6 });
  put(pg, r.contract || "-", M + nameW - contractW, y - rowH + 4.5, {
    size: 7.5,
    color: r.contract ? INK : MUTED,
    width: contractW - 3,
    align: "right",
  });
  cases(d, g, pg, r, y);
  totauxDuSalarie(d, g, pg, r, y);
  caseSignature(d, g, pg, r, y);
  y -= rowH;
  pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: GRID });
  return y;
}
