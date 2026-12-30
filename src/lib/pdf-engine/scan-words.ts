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
/** Un scan flou épaissit tout : le gras est aussi nettement plus épais que le reste de la page, sans aller au-delà d'un vrai gras. */
const [HEAVIER, SURELY_BOLD] = [1.18, 0.15];

/** Hauteur d'encre d'une ligne, en part de la taille du texte : jambages et majuscules n'y sont pas toujours. */
const above = (s: string) => (/[\p{Lu}\d bdfhkltéèêàâîïôûù€%()]/u.test(s.replace(/\s/g, "")) ? 0.72 : 0.53);
const below = (s: string) => (/[gjpqyçQ;,()]/.test(s) ? 0.21 : 0);

/** Ligne d'écriture sous un mot lu : son cadre descend plus bas s'il porte un « g » ou une virgule. */
export const footOf = ({ text, box }: OcrWord) => box.y + box.h - (below(text) / (above(text) + below(text))) * box.h;

/** Mot retenu : ni tache, ni trait pris pour une lettre. */
const isWord = (w: OcrWord) => w.conf >= SURE && !/^[|_—–\-~.'"`‘’“”=]+$/.test(w.text);

/** Deux-points lus dans un montant : « 2:522,71 » est 2 522,71 et « 576,05: » est 576,05. Une heure n'a pas trois chiffres après. Règle pure. */
export const cleanFigure = (text: string) =>
  text.replace(/^([-−]?\d{1,3})[:;](\d{3}[.,]\d{2})$/, "$1 $2").replace(/^([-−]?[\d.]*\d,\d{2})[:;]$/, "$1");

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

/** Écarts, en part de la taille du texte, entre deux morceaux d'un même nombre : après une virgule, puis entre deux milliers. */
const [AFTER_COMMA, THOUSANDS] = [0.45, 0.65];
/** Écriture de machine : une virgule et une espace y prennent la place d'une lettre. */
const [MACHINE_COMMA, MACHINE_THOUSANDS] = [0.75, 1];
const CENTS = /^\d{2}(?:[€%)\]|-]*|\s?€)$/;

/**
 * Nombre que la lecture coupe en deux : « 17.563, » et « 66 » en écriture de machine, « 46 » et « 077,92 » avec un « 1 » ou
 * une espace un peu larges. Chaque morceau tombait dans sa colonne. `row` : mots d'une ligne, de gauche à droite. Règle pure.
 */
export function wholeFigures(row: PlacedWord[], machine = false): PlacedWord[] {
  const [afterComma, between] = machine ? [MACHINE_COMMA, MACHINE_THOUSANDS] : [AFTER_COMMA, THOUSANDS];
  const out: PlacedWord[] = [];
  for (const w of row) {
    const last = out.at(-1);
    const gap = last ? (w.x0 - last.x1) / (w.y1 - w.y0) : 0;
    // Une ligne haute de 1,12 fois sa taille : celle que donne `seated`.
    // Le cadre lu d'un morceau déborde souvent sur le suivant.
    const near = (part: number) => w.x0 > last!.x0 && w.x1 >= last!.x1 - 0.2 * (w.y1 - w.y0) && gap * 1.12 < part;
    const cut =
      last &&
      ((/\d[.,]$/.test(last.text) &&
        near(afterComma) &&
        (CENTS.test(w.text) || /^\d{3}(?:[.,]\d|[.,]$)/.test(w.text))) ||
        (/^[-−(]?\d{1,3}(?:[. ]\d{3})*$/.test(last.text) && near(afterComma) && /^[.,]\d{2,3}/.test(w.text)));
    const thousands =
      last &&
      near(between) &&
      /^[-−(]?\d{1,3}(?: \d{3})*$/.test(last.text) &&
      /^\d{3}(?:[.,]\d{0,4})?[€%)-]*$/.test(w.text);
    const dot = last && /^[·•.]$/.test(w.text) && near(between) && /^[-−(]?\d{1,3}(?:\.\d{3})*$/.test(last.text);
    if (cut || dot) out[out.length - 1] = { ...last, x1: w.x1, text: last.text + (dot ? "." : w.text) };
    else if (thousands) out[out.length - 1] = { ...last, x1: w.x1, text: `${last.text} ${w.text}` };
    else out.push(w);
  }
  return out;
}

/** Toutes les lettres ont-elles la même largeur, « i » comme « m » ? Mesuré : 1 à 2 % d'écart entre les mots, 13 % et plus ailleurs. Règle pure. */
export function isMachine(words: OcrWord[]): boolean {
  const pitch = words
    .filter((w) => w.conf > 60 && /^\p{L}{5,}$/u.test(w.text))
    .map((w) => w.box.w / (w.text.length - 0.2))
    .sort((a, b) => a - b);
  const at = (part: number) => pitch[Math.floor(pitch.length * part)]!;
  return pitch.length >= 8 && at(0.8) - at(0.2) < 0.05 * at(0.5);
}

/**
 * Signes empilés lus comme une ligne verticale : la colonne des « € » d'une facture donnait « A) AH! A] » dans la case d'un
 * montant. Règle pure.
 */
export function isStack(line: OcrWord[]): boolean {
  if (line.length < 3) return false;
  const [xs, ys] = [line.map((w) => w.box.x + w.box.w / 2), line.map((w) => w.box.y + w.box.h / 2)];
  const spread = (v: number[]) =>
    v.reduce((m, n) => Math.max(m, n), -Infinity) - v.reduce((m, n) => Math.min(m, n), Infinity);
  const high = median(line.map((w) => w.box.h));
  return spread(xs) < high && spread(ys) > high * (line.length - 1);
}

/**
 * Mots d'une page scannée, dans des cadres de la hauteur de leur police comme ceux d'un PDF : le cadre lu s'arrête à l'encre,
 * et l'espace entre deux mots paraissait assez large pour ouvrir une colonne. Règle pure.
 */
export function seated(words: OcrWord[]): PlacedWord[] {
  const machine = isMachine(words);
  const usual = median(words.map((w) => w.box.h / (above(w.text) + below(w.text))));
  const lines = [...groupBy(words, (w) => String(w.line)).values()].flatMap((line) =>
    isStack(line) ? line.filter((w) => w.conf >= 70).map((w) => [w]) : [line],
  );
  const placed = lines.flatMap((line) => {
    // Une tache lue « ~ » à côté d'un « 7 » ne dit ni la hauteur ni le pied de la ligne.
    const signs = line.filter((w) => /[\p{L}\d]/u.test(w.text));
    const solid = signs.length ? signs : line;
    const high = median(solid.map((w) => w.box.h));
    const foot = median(solid.map((w) => w.box.y + w.box.h - below(w.text) * 0.9 * high));
    const size = median(solid.map((w) => w.box.h / (above(w.text) + below(w.text))));
    const pt = Math.abs(size - usual) < usual * 0.25 ? usual : size;
    return line.map(({ box, text, headless }) => ({
      x0: box.x,
      x1: box.x + box.w,
      y0: foot - pt * 0.9,
      y1: foot + pt * 0.22,
      text: headless ? `?${text}` : cleanFigure(text),
    }));
  });
  // Les deux morceaux d'un nombre sont parfois lus dans deux lignes, l'une par colonne : ils sont réunis à hauteur égale.
  placed.sort((a, b) => a.y0 - b.y0);
  const rows: PlacedWord[][] = [];
  for (const w of placed) {
    const row = rows.at(-1);
    if (row && w.y0 - row.at(-1)!.y0 < 0.15 * (w.y1 - w.y0)) row.push(w);
    else rows.push([w]);
  }
  return rows.flatMap((row) =>
    wholeFigures(
      row.sort((a, b) => a.x0 - b.x0),
      machine,
    ),
  );
}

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
  const letter = (w: OcrWord) => w.box.w / w.text.length;
  const wideness = median(read.flatMap((l) => l.line.map(letter)));
  const zones: StyledZone[] = [];
  const seen = new Map(
    words.map((w) => {
      const { x, y, w: wide, h } = w.box;
      return [w, look({ x0: x * scale, y0: y * scale, x1: (x + wide) * scale, y1: (y + h) * scale })];
    }),
  );
  const body = read.filter((l) => Math.abs(l.size - usual) < usual * 0.18).flatMap((l) => l.line);
  // Trop peu de mots pour connaître le trait ordinaire de la page.
  const stem = body.length < 12 ? 0 : median(body.flatMap((w) => seen.get(w)?.stem ?? [])) / (usual || 1);
  const heavy = Math.min(SURELY_BOLD, Math.max(BOLD, stem * HEAVIER));
  const placed = read.map(({ line, foot, size }) => {
    // La lecture varie d'un point ou deux d'une ligne à l'autre : le corps du texte garde une seule taille.
    // Un trait de tableau pris dans la ligne la fait paraître haute ; ses lettres, elles, gardent leur largeur.
    const tall = size > usual && median(line.map(letter)) < 1.25 * wideness;
    const near = Math.abs(size - usual) < usual * 0.18 || tall;
    const pt = Math.max(5, Math.min(72, Math.round((near ? usual : size) * 2) / 2));
    const row = line.map((w, i): PlacedWord => ({
      x0: w.box.x * scale,
      x1: (w.box.x + w.box.w) * scale,
      y0: foot - pt * 0.9,
      y1: foot + pt * 0.22,
      // Une puce ronde est souvent lue « ¢ ».
      text: !i && line.length > 1 && /^[¢©°®]$/.test(w.text) ? "•" : w.headless ? `?${w.text}` : w.text,
    }));
    // « 11 610,60 » : l'encre d'un « 1 » est étroite, l'espace des milliers paraît alors plus large qu'elle ne l'est.
    row.forEach((w, i) => {
      const next = row[i + 1];
      if (next && /^\d{1,3}$/.test(w.text) && /^\d{3}(\D|$)/.test(next.text) && next.x0 - w.x1 < pt * 0.65)
        w.x1 = Math.max(w.x1, next.x0 - pt * 0.2);
    });
    // Une ligne de facture peut mêler un titre en gras et un montant ordinaire : le style se juge morceau par morceau.
    const looks = line.map((w, i) => {
      return { word: row[i]!, seen: seen.get(w) ?? null, letters: w.text.length };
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
      const bold = median(known.map((k) => k.stem)) > pt * heavy;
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
