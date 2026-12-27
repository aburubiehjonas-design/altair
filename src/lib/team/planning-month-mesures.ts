/** Mesures du tableau du planning du mois en PDF. */
import { logged } from "@/lib/fallback";
import { embedPngSafe } from "@/lib/images/safe-image";
import type { PDFDocument } from "pdf-lib";
import { H, M, type Plume, W as A4 } from "./planning-month-dessin";
import { gridSummary, type MonthGridRow } from "./planning-month-grille";

/** Sous 13 points, « 10h30 » et le numéro du jour ne tiennent plus dans leur case. */
const JOUR_MINIMUM = 13;

/** Colonnes du tableau du mois : largeurs et positions, selon ce qu'il y a à montrer (bande, repas, acompte, signature…). */
export async function mesurer(d: Plume) {
  const { p, doc } = d;
  const resume = gridSummary(p);
  const { allRows, legend, countCols, hasHalf, hasBank, hasMeals, hasAdvance, hasSeizure, hasSignature } = resume;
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
      (A4 - 2 * M - nameW - hoursW - daysW - bankW - payW - sigW - JOUR_MINIMUM * p.days.length) /
        Math.max(1, countCols.length),
    ),
  );
  // Beaucoup de colonnes de paie : la page s'agrandit, aux proportions A4, au lieu d'écraser les jours (« 10… » pour
  // 10h30, C12-222). À l'impression, elle est ramenée au format du papier.
  const autour = 2 * M + nameW + hoursW + daysW + bankW + payW + sigW + countCols.length * cntW;
  const W = autour + JOUR_MINIMUM * p.days.length > A4 + 0.01 ? autour + (JOUR_MINIMUM + 1) * p.days.length : A4;
  const cellW = (W - autour) / p.days.length;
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
  return {
    ...resume,
    W,
    H: (W * H) / A4,
    sigImages,
    sigPages,
    legendH,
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
    rowH,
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
  };
}
export type Grille = Awaited<ReturnType<typeof mesurer>>;
