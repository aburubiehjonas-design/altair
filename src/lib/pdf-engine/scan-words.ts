/**
 * AltairPDF, « PDF en Word » d'une page scannée : mots lus par OCR remis en lignes, avec une taille et une couleur de texte
 * plausibles (chantier 20, tour 11). Règles pures.
 */
import type { OcrWord } from "./helpers";
import type { PlacedWord } from "./rows";
import type { StyledZone } from "./word-layout";

/** En dessous, Tesseract a lu une tache, un logo ou un bout de photo. */
const SURE = 25;

/** Hauteur d'encre d'une ligne, en part de la taille du texte : jambages et majuscules n'y sont pas toujours. */
const above = (s: string) => (/[\p{Lu}\d bdfhkltéèêàâîïôûù€%()]/u.test(s.replace(/\s/g, "")) ? 0.72 : 0.53);
const below = (s: string) => (/[gjpqyçQ;,()]/.test(s) ? 0.21 : 0);

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/**
 * `scale` : points du PDF par point de l'image lue. `dark` dit si le fond est foncé sous une zone, en points : le texte y
 * est alors blanc.
 */
export function scanLayout(
  words: OcrWord[],
  scale: number,
  dark: (b: { x0: number; y0: number; x1: number; y1: number }) => boolean,
): { blocks: PlacedWord[][][]; zones: StyledZone[] } {
  const lines = new Map<number, OcrWord[]>();
  for (const w of words)
    if (w.conf >= SURE && !/^[|_—–\-~.'"`‘’“”=]+$/.test(w.text)) lines.set(w.line, [...(lines.get(w.line) ?? []), w]);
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
    const zone = { x0: row[0]!.x0, x1: Math.max(...row.map((w) => w.x1)), y0: row[0]!.y0, y1: row[0]!.y1 };
    const color = dark(zone) ? "ffffff" : "000000";
    zones.push({ ...zone, style: { font: "Arial", bold: false, italic: false, size: pt, color } });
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
