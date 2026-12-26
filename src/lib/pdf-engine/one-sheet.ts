/**
 * AltairPDF, « PDF en Excel » sur une seule feuille : un tableau de plusieurs pages d'un seul tenant (chantier 20, tour 44).
 * Règles pures. Un en-tête, un pied et des titres de colonnes répétés à chaque page empêchaient de trier et de filtrer.
 */
import { readAmount } from "./tables";

type Rows = string[][];
/** Lignes d'un en-tête ou d'un pied au plus. */
const MOST = 3;

const blank = (r: string[] | undefined) => !r?.some((c) => c.trim());
const key = (r: string[]) =>
  r
    .map((c) => c.trim())
    .join("\t")
    .trimEnd();
const money = (r: string[]) => r.some((c) => /[.,]\d{2}\b/.test(c) && readAmount(c) !== null);

/** « Page 1 », « page 1/3 », ou un numéro seul. */
const NUMBERED = /\bp(age|\.)?\s?\d|^\W{0,5}\d+(\s?(\/|sur|de)\s?\d+)?\W{0,5}$/i;

/** Même ligne, `step` pages plus loin : seul un numéro de page y change. */
function repeats(a: string[], b: string[], step: number): boolean {
  if (money(a) || key(a).replace(/\d+/g, "#") !== key(b).replace(/\d+/g, "#")) return false;
  const [m, n] = [key(a).match(/\d+/g) ?? [], key(b).match(/\d+/g) ?? []];
  if (m.every((v, i) => v === n[i])) return true;
  // « Semaine 12 » puis « Semaine 13 » : un titre propre à chaque page, il ne se perd pas.
  return NUMBERED.test(key(a)) && m.every((v, i) => v === n[i] || Number(n[i]) - Number(v) === step);
}

/** Lignes du premier (ou du dernier) groupe de chaque page, si toutes les pages ont le même ; 0 sinon. */
function common(pages: Rows[]): number {
  const count = pages[0]!.findIndex(blank);
  if (pages.length < 2 || count < 1 || count > MOST) return 0;
  // Deux lignes à plusieurs cases : un petit tableau, dont les valeurs peuvent être les mêmes d'une page à l'autre.
  if (pages[0]!.slice(0, count).filter((r) => r.filter((c) => c.trim()).length > 1).length > 1) return 0;
  const same = pages.every(
    (p, i) =>
      blank(p[count]) && p.length > count + 1 && p.slice(0, count).every((r, k) => repeats(pages[0]![k]!, r, i)),
  );
  return same ? count : 0;
}

/** Pages mises bout à bout. L'en-tête reste une fois en haut, le pied une fois en bas, les titres de colonnes une fois. */
export function oneSheet(all: Rows[]): { rows: Rows; dropped: number } {
  const pages = all.filter((p) => p.length);
  const head = common(pages);
  const foot = common(pages.map((p) => [...p].reverse()));
  const rows: Rows = [];
  let dropped = 0;
  /** Début du dernier groupe écrit, tenu à jour : le rechercher relisait tout le tableau à chaque page (C13-203). */
  let start = 0;
  const add = (body: Rows) => {
    const last = body.findLastIndex(blank);
    if (last >= 0) start = rows.length + last + 1;
    for (const r of body) rows.push(r);
  };
  pages.forEach((page, i) => {
    const from = i && head ? head + 1 : 0;
    const to = foot && i < pages.length - 1 ? page.length - foot - 1 : page.length;
    let body = from < to ? page.slice(from, to) : page;
    dropped += page.length - body.length;
    if (!i) return add(body);
    // Dernier groupe écrit : le tableau continue si la page reprend ses titres.
    const titles = rows[start];
    const joins = titles && titles.filter((c) => c.trim()).length > 1 && rows.length > start + 1;
    if (joins && body[0] && key(titles) === key(body[0])) {
      body = body.slice(1);
      dropped++;
    } else add([[]]);
    add(body);
  });
  return { rows, dropped };
}
