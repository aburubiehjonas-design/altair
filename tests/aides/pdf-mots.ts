import { getDocumentProxy } from "unpdf";

/** Un texte écrit sur une page de PDF, avec sa place en points (origine en bas à gauche). */
export type Mot = { page: number; texte: string; x: number; y: number; fin: number; taille: number };
/** Une image posée sur une page : coin bas gauche, largeur et hauteur. */
export type Image = { page: number; x: number; y: number; l: number; h: number };
type Matrice = [number, number, number, number, number, number];

const fois = (m: Matrice, n: Matrice): Matrice => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
// Numéros des opérations de dessin dans pdf.js : garder l'état, le rendre, déplacer, poser une image.
const GARDER = 10,
  RENDRE = 11,
  DEPLACER = 12,
  IMAGE = 85;

/** Tous les textes et toutes les images d'un PDF, avec la taille de chaque page. */
export async function lirePlaces(octets: Uint8Array) {
  const pdf = await getDocumentProxy(octets);
  const mots: Mot[] = [],
    images: Image[] = [],
    pages: { l: number; h: number }[] = [];
  for (let page = 1; page <= pdf.numPages; page++) {
    const pg = await pdf.getPage(page);
    const [x0, y0, x1, y1] = pg.view as [number, number, number, number];
    pages.push({ l: x1 - x0, h: y1 - y0 });
    for (const i of (await pg.getTextContent()).items)
      if ("str" in i && i.str.trim()) {
        const t = i.transform as Matrice;
        mots.push({ page, texte: i.str, x: t[4], y: t[5], fin: t[4] + i.width, taille: Math.hypot(t[2], t[3]) });
      }
    const { fnArray, argsArray } = await pg.getOperatorList();
    let m: Matrice = [1, 0, 0, 1, 0, 0];
    const pile: Matrice[] = [];
    fnArray.forEach((fn: number, k: number) => {
      if (fn === GARDER) pile.push(m);
      else if (fn === RENDRE) m = pile.pop() ?? m;
      else if (fn === DEPLACER) m = fois(m, Array.from(argsArray[k] as ArrayLike<number>) as Matrice);
      else if (fn === IMAGE) images.push({ page, x: m[4], y: m[5], l: m[0], h: m[3] });
    });
  }
  return { mots, images, pages };
}

/** Couples de textes d'une même page qui s'écrivent l'un sur l'autre (tolérance d'un demi-point). */
export function chevauchements(mots: readonly Mot[]): string[] {
  const out: string[] = [];
  mots.forEach((a, i) => {
    for (const b of mots.slice(i + 1)) {
      if (a.page !== b.page || a.fin <= b.x + 0.5 || b.fin <= a.x + 0.5) continue;
      const [haut, bas] = a.y >= b.y ? [a, b] : [b, a];
      // Une ligne au-dessus d'une autre a besoin d'environ la hauteur de ses capitales.
      if (haut.y - bas.y < bas.taille * 0.72) out.push(`p${a.page} « ${a.texte} » sur « ${b.texte} »`);
    }
  });
  return out;
}

/** Textes qui sortent des marges de leur page (2 points tolérés à droite : la mesure compte l'approche des lettres, pas le dessin). */
export const horsMarges = (
  { mots, pages }: { mots: readonly Mot[]; pages: readonly { l: number; h: number }[] },
  marge: number,
) =>
  mots
    .filter((m) => {
      const p = pages[m.page - 1]!;
      return m.x < marge - 0.5 || m.fin > p.l - marge + 2 || m.y < marge - 0.5 || m.y + m.taille > p.h;
    })
    .map((m) => `p${m.page} « ${m.texte} »`);
