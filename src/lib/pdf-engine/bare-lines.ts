/**
 * AltairPDF : traits d'un tableau scanné effacés avant sa lecture (chantier 20, tour 128). Collés aux chiffres, ils étaient lus
 * comme des lettres (« 72) | ») ou rendaient le montant illisible. Serveur seulement.
 */
import { createCanvas, type Image } from "@napi-rs/canvas";
import { setImmediate } from "node:timers/promises";
import { findRules, RULES_DPI, tooVast, type Rule } from "./ruled";

/** Un trait de tableau fait au moins un centimètre : plus long que le jambage d'une lettre de titre courant. */
const SHORTEST = 40;
/** Un tableau a au moins trois traits verticaux qui en croisent deux autres : un cadre, un plan ou une carte sont lus tels quels. */
const FEW = 3;
/** Au-delà, un dessin technique ou une trame : la page est lue telle quelle. */
const MOST = 400;
/** Épaisseur d'un trait, au plus, en part de pouce : au-delà, une lettre le touche ou c'est un aplat. */
const THICK = 1 / 40;
/** Part de la largeur de la page au-delà de laquelle un trait horizontal sépare des lignes de tableau. */
const WIDE = 0.5;
/** Écart, en part de la page, entre un trait et celui qu'il touche. */
const NEAR = 0.006;
/** Écart de gris avec le papier à partir duquel un point fait partie du trait. */
const DARK = 24;

/** Un trait se voit sur presque toute sa longueur, et seul (sans lettre qui le touche) sur une bonne part. */
const [SEEN, ALONE] = [0.85, 0.35];
/** Part de ces points où ses deux bords restent à leur place. */
const STEADY = 0.7;
/** Longueur sur laquelle la place du trait est mesurée : il dévie à peine, une lettre voisine ne doit pas l'attirer. */
const PIECE = 60;

const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]!;

/** Un papier passé de travers dans le scanner donne un trait un peu courbe : il est suivi, morceau par morceau, là où il est plein. */
function path(v: (i: number, p: number) => number, thick: number, { at, from, to }: Rule, most: number): number[] {
  const places: number[] = [];
  const [first, last] = [Math.max(0, at - 2 * most), Math.min(thick - 1, at + 2 * most)];
  for (let start = from; start <= to; start += PIECE) {
    const end = Math.min(to, start + PIECE - 1);
    const dark = new Array<number>(last - first + 1).fill(0);
    for (let i = start; i <= end; i++) {
      let paper = 0;
      for (let p = first; p <= last; p++) paper = Math.max(paper, v(i, p));
      for (let p = first; p <= last; p++) if (paper - v(i, p) >= DARK) dark[p - first]!++;
    }
    let best = at;
    let far = Infinity;
    for (let p = first; p <= last; p++)
      if (dark[p - first]! >= SEEN * (end - start + 1) && Math.abs(p - at) < far) [best, far] = [p, Math.abs(p - at)];
    places.push(best);
  }
  return places;
}

/**
 * Efface dans `gray` (`step` : d'un point au suivant dans l'épaisseur du trait, `along` : dans sa longueur) un trait attendu
 * vers `at`, entre `from` et `to`. Sa place et son épaisseur sont prises là où rien ne le touche ; il est effacé partout, sauf
 * où une lettre le traverse. Une suite de lettres alignées n'est pas un trait. Rend vrai s'il est effacé. Règle pure.
 */
export function eraseRule(
  gray: Uint8Array,
  size: { thick: number; step: number; along: number },
  { at, from, to }: Rule,
  { reach, most }: { reach: number; most: number },
): boolean {
  const v = (i: number, p: number) => gray[i * size.along + p * size.step]!;
  const places = path(v, size.thick, { at, from, to }, most);
  /** Place du trait et bornes du regard, au point `i` de sa longueur. */
  const around = (i: number) => {
    const here = places[Math.floor((i - from) / PIECE)]!;
    return [here, Math.max(0, here - reach - most), Math.min(size.thick - 1, here + reach + most)] as const;
  };
  const paperAt = (i: number, low: number, high: number) => {
    let paper = 0;
    for (let p = low; p <= high; p++) paper = Math.max(paper, v(i, p));
    return paper;
  };
  const pieces: { a: number[]; b: number[] }[] = [];
  let [dark, alone] = [0, 0];
  for (let i = from; i <= to; i++) {
    const piece = (pieces[Math.floor((i - from) / PIECE)] ??= { a: [], b: [] });
    const [here, low, high] = around(i);
    let core = Math.max(low, here - reach);
    for (let p = core + 1; p <= Math.min(high, here + reach); p++) if (v(i, p) < v(i, core)) core = p;
    const paper = paperAt(i, low, high);
    if (paper - v(i, core) < DARK) continue;
    dark++;
    let [a, b] = [core, core];
    while (a > low && paper - v(i, a - 1) >= DARK) a--;
    while (b < high && paper - v(i, b + 1) >= DARK) b++;
    if (b - a + 1 > most || a === low || b === high) continue;
    alone++;
    piece.a.push(a);
    piece.b.push(b);
  }
  const long = to - from + 1;
  if (dark < SEEN * long || alone < ALONE * long) return false;
  // Le bas de chiffres ronds se suit aussi, mais il ondule : un trait garde ses bords.
  const steady = pieces.reduce((n, p) => {
    if (p.a.length < 5) return n;
    const [a, b] = [median([...p.a]), median([...p.b])];
    return n + p.a.filter((v, i) => Math.abs(v - a) <= 1 && Math.abs(p.b[i]! - b) <= 1).length;
  }, 0);
  if (steady < STEADY * alone) return false;
  const known = pieces.map((p) => (p.a.length > 4 ? { a: median(p.a), b: median(p.b) } : null));
  for (let i = from; i <= to; i++) {
    const n = Math.floor((i - from) / PIECE);
    let place = known[n];
    for (let d = 1; !place && d < known.length; d++) place = known[n - d] ?? known[n + d];
    if (!place) return false;
    const [, low, high] = around(i);
    const [a, b] = [Math.max(low + 1, place.a - 1), Math.min(high - 1, place.b + 1)];
    const paper = paperAt(i, low, high);
    if (paper - v(i, a - 1) >= DARK && paper - v(i, b + 1) >= DARK) continue;
    // La teinte du côté le plus clair : le blanc le plus vif de la page y laisserait une bande, lue comme un souligné.
    const beside = (first: number, last: number) => {
      let [sum, n] = [0, 0];
      for (let p = Math.max(low, first); p <= Math.min(high, last); p++, n++) sum += v(i, p);
      return n ? sum / n : 0;
    };
    const fill = Math.max(beside(a - 3, a - 1), beside(b + 1, b + 3));
    for (let p = a; p <= b; p++) gray[i * size.along + p * size.step] = fill;
  }
  return true;
}

/** Ligne après ligne, en rendant la main au serveur. */
async function byRows(height: number, row: (y: number) => void) {
  for (let y = 0; y < height; y++) {
    row(y);
    if (y % 400 === 399) await setImmediate();
  }
}

/** La même image sans les traits de ses tableaux, `null` s'il n'y en a pas. */
export async function withoutRules(img: Image, dpi: number) {
  const k = Math.min(1, RULES_DPI / dpi);
  const [w, h] = [Math.ceil(img.width * k), Math.ceil(img.height * k)];
  if (tooVast({ width: w, height: h })) return null;
  const small = createCanvas(w, h).getContext("2d");
  small.imageSmoothingQuality = "high";
  small.drawImage(img, 0, 0, w, h);
  const rgba = small.getImageData(0, 0, w, h).data;
  const data = Uint8Array.from({ length: w * h }, (_, i) => rgba[i * 4 + 1]!);
  const { across, down } = findRules({ width: w, height: h, per: 1, data }, SHORTEST);
  if (down.length < FEW || across.length + down.length > MOST) return null;
  const meets = (r: Rule, d: Rule) =>
    d.at >= r.from - NEAR && d.at <= r.to + NEAR && r.at >= d.from - NEAR && r.at <= d.to + NEAR;
  if (down.filter((d) => across.filter((r) => meets(r, d)).length > 1).length < FEW) return null;
  // Un trait horizontal de tableau va d'un trait vertical à un autre, ou traverse la page ; un texte souligné reste tel quel.
  const crosses = (r: Rule) => down.filter((d) => d.at >= r.from - NEAR && d.at <= r.to + NEAR).length > 1;
  const wide = across.filter((r) => r.to - r.from > WIDE || crosses(r));
  await setImmediate();
  const canvas = createCanvas(img.width, img.height);
  const g = canvas.getContext("2d");
  g.drawImage(img, 0, 0);
  const page = g.getImageData(0, 0, img.width, img.height);
  const gray = new Uint8Array(img.width * img.height);
  await byRows(img.height, (y) => {
    for (let i = y * img.width, end = i + img.width; i < end; i++) gray[i] = page.data[i * 4 + 1]!;
  });
  let erased = 0;
  const limits = { reach: Math.ceil(1.5 / k), most: Math.max(4, Math.round(dpi * THICK)) };
  for (const [rules, thick, long, step, along] of [
    [down, img.width, img.height, 1, img.width],
    [wide, img.height, img.width, img.width, 1],
  ] as const)
    for (const r of rules) {
      const fit = {
        at: Math.round(r.at * thick),
        from: Math.max(0, Math.floor(r.from * long)),
        to: Math.min(long - 1, Math.ceil(r.to * long)),
      };
      if (eraseRule(gray, { thick, step, along }, fit, limits)) erased++;
      await setImmediate();
    }
  if (!erased) return null;
  await byRows(img.height, (y) => {
    for (let i = y * img.width, end = i + img.width; i < end; i++)
      page.data[i * 4] = page.data[i * 4 + 1] = page.data[i * 4 + 2] = gray[i]!;
  });
  g.putImageData(page, 0, 0);
  return canvas;
}
