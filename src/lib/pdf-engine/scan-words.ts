/**
 * AltairPDF, « PDF en Word » d'une page scannée : mots lus par OCR remis en lignes, avec une taille et une couleur de texte
 * plausibles (chantier 20, tour 11). Règles pures.
 */
import { groupBy, pushTo } from "@/lib/cache/memo";
import type { OcrWord } from "./helpers";
import type { PlacedWord } from "./rows";
import type { StyledZone } from "./word-layout";

/** En dessous, Tesseract a lu une tache, un logo ou un bout de photo. */
const SURE = 25;

/** Trait d'un texte ordinaire : un dixième de sa taille ; en gras, un sixième. */
const BOLD = 0.115;

/** Hauteur d'encre d'une ligne, en part de la taille du texte : jambages et majuscules n'y sont pas toujours. */
const above = (s: string) => (/[\p{Lu}\d bdfhkltéèêàâîïôûù€%()]/u.test(s.replace(/\s/g, "")) ? 0.72 : 0.53);
const below = (s: string) => (/[gjpqyçQ;,()]/.test(s) ? 0.21 : 0);

/** Mot retenu : ni tache, ni trait pris pour une lettre. */
const isWord = (w: OcrWord) => w.conf >= SURE && !/^[|_—–\-~.'"`‘’“”=]+$/.test(w.text);

/** Mots sûrs qu'il faut autour d'un mot mal reconnu pour le garder, et leur part dans la ligne. */
const AROUND = 4;
const MOSTLY = 0.7;

/**
 * Mots retenus. Au milieu d'une ligne bien lue, un mot peu reconnu (« l'océan, », « Emma/Ema ») est un mot, pas une tache :
 * l'écarter trouait la phrase sans rien dire. Sa taille doit être celle de ses voisins.
 */
export function readWords(words: OcrWord[]): OcrWord[] {
  const kept = new Set(words.filter(isWord));
  for (const line of groupBy(words, (w) => String(w.line)).values()) {
    if (line.every((w) => kept.has(w))) continue;
    const sure = line.filter((w) => w.conf >= SURE_ALONE && /[\p{L}\d]{2}/u.test(w.text));
    if (sure.length < AROUND || sure.length < MOSTLY * line.length) continue;
    const high = median(sure.map((w) => w.box.h));
    const letter = median(sure.map((w) => w.box.w / w.text.length));
    for (const w of line) {
      const wide = w.box.w / w.text.length / letter;
      if (/[\p{L}\d]/u.test(w.text) && w.box.h < 1.6 * high && wide > 0.4 && wide < 2.2) kept.add(w);
    }
  }
  return words.filter((w) => kept.has(w));
}

/** En dessous, une ligne d'une à trois lettres est plus souvent un logo ou une tache qu'un mot. */
const SURE_ALONE = 60;

/**
 * Mots à réécrire par-dessus l'image. Une courte ligne douteuse n'en fait pas partie : un logo pris pour un « h » serait
 * effacé et remplacé par la lettre. Elle reste dans l'image, donc rien n'est perdu ; un chiffre, lui, est toujours repris.
 * `onlyTall` : seulement les lignes bien plus hautes que le texte, quand l'image n'est pas gardée dessous.
 */
export function certainWords(words: OcrWord[], onlyTall = false): OcrWord[] {
  const sure = readWords(words);
  const tall = onlyTall ? 2 * median(sure.map((w) => w.box.h)) : 0;
  const lines = groupBy(sure, (w) => String(w.line));
  return [...lines.values()].flatMap((line) => {
    const signs = line.map((w) => w.text).join("");
    const doubtful = line.every((w) => w.conf < SURE_ALONE && w.box.h >= tall);
    return signs.length <= 3 && !/\d/.test(signs) && doubtful ? [] : line;
  });
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/**
 * `scale` : points du PDF par point de l'image lue. `look` donne la couleur d'une zone en points et l'épaisseur de ses
 * traits, en points aussi.
 */
export function scanLayout(
  words: OcrWord[],
  scale: number,
  look: (b: { x0: number; y0: number; x1: number; y1: number }) => { color: string; stem: number } | null,
): { blocks: PlacedWord[][][]; zones: StyledZone[] } {
  const lines = new Map<number, OcrWord[]>();
  for (const w of readWords(words)) pushTo(lines, w.line, w);
  const read = [...lines.values()].map((line) => {
    const text = line.map((w) => w.text).join("");
    // Médianes : un trait de tableau pris dans un mot ne grossit pas toute la ligne.
    const foot = median(line.map((w) => w.box.y + w.box.h - below(w.text) * 0.9 * median(line.map((x) => x.box.h))));
    const size = median(line.map((w) => (w.box.h * scale) / (above(w.text) + below(w.text))));
    return { line, text, foot: foot * scale, size };
  });
  const usual = median(read.flatMap((l) => l.line.map(() => l.size)));
  const zones: StyledZone[] = [];
  const placed = read.map(({ line, foot, size }) => {
    // La lecture varie d'un point ou deux d'une ligne à l'autre : le corps du texte garde une seule taille.
    const near = Math.abs(size - usual) < usual * 0.18;
    const pt = Math.max(5, Math.min(72, Math.round((near ? usual : size) * 2) / 2));
    const row = line.map((w, i): PlacedWord => ({
      x0: w.box.x * scale,
      x1: (w.box.x + w.box.w) * scale,
      y0: foot - pt * 0.9,
      y1: foot + pt * 0.22,
      // Une puce ronde est souvent lue « ¢ ».
      text: !i && line.length > 1 && /^[¢©°®]$/.test(w.text) ? "•" : w.text,
    }));
    // « 11 610,60 » : l'encre d'un « 1 » est étroite, l'espace des milliers paraît alors plus large qu'elle ne l'est.
    row.forEach((w, i) => {
      const next = row[i + 1];
      if (next && /^\d{1,3}$/.test(w.text) && /^\d{3}(\D|$)/.test(next.text) && next.x0 - w.x1 < pt * 0.65)
        w.x1 = Math.max(w.x1, next.x0 - pt * 0.2);
    });
    // Une ligne de facture peut mêler un titre en gras et un montant ordinaire : le style se juge morceau par morceau.
    const looks = line.map((w, i) => {
      const { x, y, w: wide, h } = w.box;
      const seen = look({ x0: x * scale, y0: y * scale, x1: (x + wide) * scale, y1: (y + h) * scale });
      return { word: row[i]!, seen, letters: w.text.length };
    });
    const parts: (typeof looks)[] = [];
    for (const l of looks) {
      const last = parts.at(-1)?.at(-1);
      if (last && l.word.x0 - last.word.x1 < pt * 1.2) parts.at(-1)!.push(l);
      else parts.push([l]);
    }
    for (const part of parts) {
      const known = part.flatMap((l) => (l.seen ? Array<typeof l.seen>(l.letters).fill(l.seen) : []));
      const colors = new Map<string, number>();
      for (const k of known) colors.set(k.color, (colors.get(k.color) ?? 0) + 1);
      const color = [...colors].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "000000";
      const bold = median(known.map((k) => k.stem)) > pt * BOLD;
      zones.push({
        x0: part[0]!.word.x0,
        x1: Math.max(...part.map((l) => l.word.x1)),
        y0: part[0]!.word.y0,
        y1: part[0]!.word.y1,
        style: { font: "Arial", bold, italic: false, size: pt, color },
      });
    }
    return row;
  });
  // Un bloc par suite de lignes rapprochées qui se recouvrent en largeur.
  const blocks: PlacedWord[][][] = [];
  for (const row of placed) {
    const last = blocks.at(-1)?.at(-1);
    const close =
      last &&
      row[0]!.y0 >= last[0]!.y0 &&
      row[0]!.y0 - last[0]!.y1 < (row[0]!.y1 - row[0]!.y0) * 0.8 &&
      row[0]!.x0 < last.at(-1)!.x1 &&
      row.at(-1)!.x1 > last[0]!.x0;
    if (close) blocks.at(-1)!.push(row);
    else blocks.push([row]);
  }
  return { blocks, zones };
}
