/**
 * AltairPDF, « PDF en Word » : les mots d'une page, leur police, puis leurs paragraphes. Règles pures.
 */
import { linkedWords } from "./page-links";
import type { Raster } from "./page-raster";
import type { PlacedWord } from "./rows";
import type { Align, Para, Run } from "./docx";
import {
  MOST_STEPS,
  PICTOS,
  boxOf,
  cx,
  cy,
  joinLines,
  median,
  shadeOf,
  stepsOf,
  type Box,
  type Style,
  type WordPage,
} from "./word-layout";

/** La page dessinée sans son texte, pour lire les couleurs. */
export type Dessin = { image: Raster; scale: number; paper: string | null };
type Styles = Map<PlacedWord, Style>;
/** Ce que chaque paragraphe a besoin de savoir de sa page. */
export type Textes = {
  page: WordPage;
  styles: Styles;
  /** Taille ordinaire du texte. */
  usual: number;
  /** Première ligne de chaque bloc : jusqu'où va un texte parti du même bord. */
  reach: Box[];
};

export const sameStyle = (a: Style, b: Style) =>
  a.font === b.font &&
  a.size === b.size &&
  a.bold === b.bold &&
  a.italic === b.italic &&
  a.color === b.color &&
  a.link === b.link &&
  a.mark === b.mark &&
  a.lift === b.lift &&
  a.back === b.back;

const channels = (c: number) => [c >> 16, (c >> 8) & 255, c & 255] as const;
export const brightness = (c: number) => {
  const [r, g, b] = channels(c);
  return 0.3 * r + 0.59 * g + 0.11 * b;
};
const alike = (a: number, b: number) => channels(a).every((v, i) => Math.abs(v - channels(b)[i]!) < 40);

/** Le mot est écrit sur autre chose que le papier de la page. */
function onPicture(image: Raster, scale: number, b: Box, paper: number): boolean {
  if (image.per !== 3) return false;
  let [own, all] = [0, 0];
  for (let y = Math.max(0, Math.floor(b.y0 * scale)); y <= Math.min(image.height - 1, b.y1 * scale); y++)
    for (let x = Math.max(0, Math.floor(b.x0 * scale)); x <= Math.min(image.width - 1, b.x1 * scale); x++) {
      const i = (y * image.width + x) * 3;
      if (alike((image.data[i]! << 16) | (image.data[i + 1]! << 8) | image.data[i + 2]!, paper)) own++;
      all++;
    }
  return all > 0 && own < 0.7 * all;
}

/** Police de chaque mot, lue dans les zones de la page, puis ses soulignements et ses exposants. */
function policesDe(page: WordPage, words: PlacedWord[], body: number): Styles {
  const fallback: Style = {
    font: "Arial",
    size: Math.max(6, body * 0.85),
    bold: false,
    italic: false,
    color: "000000",
  };
  const spend = stepsOf(MOST_STEPS / 5);
  // Rangées par hauteur : chaque mot ne regarde que ses voisines, et une page très dense garde toutes ses polices.
  const zones = page.zones.map((z, i) => ({ z, i, y: cy(z) })).sort((a, b) => a.y - b.y);
  const styleAt = (w: PlacedWord): Style => {
    const reach = (w.y1 - w.y0) * 0.8;
    let [low, high] = [0, zones.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (zones[mid]!.y < cy(w) - reach) low = mid + 1;
      else high = mid;
    }
    let best: (typeof zones)[number] | undefined;
    let far = Infinity;
    for (; low < zones.length && zones[low]!.y <= cy(w) + reach && spend(1); low++) {
      const o = zones[low]!;
      if (cx(w) < o.z.x0 - 2 || cx(w) > o.z.x1 + 2) continue;
      const d = Math.abs(o.y - cy(w));
      // À distance égale, la première écrite dans le document.
      if (d < reach && (d < far || (d === far && o.i < best!.i))) [best, far] = [o, d];
    }
    return best?.z.style ?? fallback;
  };
  const styles = new Map(words.map((w) => [w, styleAt(w)]));
  if (page.links) {
    const linked = linkedWords(page.links, words);
    for (const w of words) styles.set(w, { ...styles.get(w)!, link: linked.get(w) });
  }
  if (!page.scan) {
    for (const [w, mark] of page.marks ?? []) if (styles.has(w)) styles.set(w, { ...styles.get(w)!, mark });
    for (const w of words) {
      if (!w.sign) continue;
      const { size, mark } = styles.get(w.sign.base) ?? styles.get(w)!;
      // Word rapetisse lui-même le signe : il garde la taille du mot voisin.
      styles.set(w, { ...styles.get(w)!, size, lift: w.sign.lift, ...(mark ? { mark } : {}) });
    }
  }
  return styles;
}

/** Couleur de fond d'une zone, dans la limite de ce qu'une page peut faire relire. */
function couleursDe(page: WordPage, raster: Dessin | undefined) {
  // Des milliers de textes grands comme la page feraient relire l'image entière à chacun : huit fois la page au plus.
  const area = raster ? raster.image.width * raster.image.height : 0;
  const look = stepsOf(Math.max(MOST_STEPS / 2, 8 * area));
  const mayLook = (b: Box) => {
    if (!raster) return false;
    const across = Math.min(raster.image.width, Math.max(0, b.x1 - b.x0) * raster.scale + 1);
    return look(across * Math.min(raster.image.height, Math.max(0, b.y1 - b.y0) * raster.scale + 1));
  };
  const shade = (b: Box) => {
    if (!mayLook(b)) return null;
    const color = shadeOf(raster?.image, raster?.scale ?? 1, b, page.scan);
    return color === raster?.paper ? null : color;
  };
  return { mayLook, shade };
}
export type Couleurs = ReturnType<typeof couleursDe>;

/** Mots surlignés, et textes clairs écrits sur une image. */
function surligner(page: WordPage, raster: Dessin, words: PlacedWord[], styles: Styles, { mayLook, shade }: Couleurs) {
  // Mots surlignés : la couleur derrière chacun, gardée à la fin seulement si ce n'est pas celle de tout le paragraphe.
  const compare = stepsOf(MOST_STEPS);
  for (const w of words) {
    if (!compare(page.images.length)) break;
    if (page.images.some((m) => cx(w) > m.x && cx(w) < m.x + m.w && cy(w) > m.y && cy(w) < m.y + m.h)) continue;
    const back = shade(w);
    // Un surlignage déborde au-dessus des lettres ; l'encre d'une grosse lettre étroite, non.
    if (back && back === shade({ ...w, y1: w.y0 + 0.12 * (w.y1 - w.y0) })) styles.set(w, { ...styles.get(w)!, back });
  }
  // Texte clair écrit sur une image : l'image est reprise sans lui, et il serait illisible sur le blanc de la page.
  const paper = parseInt(raster.paper ?? "ffffff", 16);
  for (const w of words) {
    const style = styles.get(w)!;
    if (alike(parseInt(style.color, 16), paper) && mayLook(w) && onPicture(raster.image, raster.scale, w, paper))
      styles.set(w, { ...style, pale: true });
  }
}

export function lireTextes(page: WordPage, words: PlacedWord[], body: number, raster: Dessin | undefined) {
  const styles = policesDe(page, words, body);
  const couleurs = couleursDe(page, raster);
  if (raster && !page.scan) surligner(page, raster, words, styles, couleurs);
  const t: Textes = {
    page,
    styles,
    usual: median(words.map((w) => styles.get(w)!.size)),
    reach: page.blocks.slice(0, 2000).flatMap((b) => (b[0]?.length ? [boxOf(b[0])] : [])),
  };
  return { t, couleurs };
}

/** Mot posé sur le papier : le reste de sa ligne peut être surligné, pas lui. */
export const onPaper = (w: PlacedWord, raster: Dessin | undefined, { shade, mayLook }: Couleurs) =>
  !!raster &&
  !shade(w) &&
  mayLook(w) &&
  !onPicture(raster.image, raster.scale, w, parseInt(raster.paper ?? "ffffff", 16));

function runsOf(lines: PlacedWord[][], t: Textes): Run[] {
  const runs: Run[] = [];
  const add = (text: string, style: Style) => {
    const last = runs.at(-1);
    if (last && sameStyle(last, style)) last.text += text;
    else runs.push({ ...style, text });
  };
  lines.forEach((line, li) =>
    line.forEach((w, wi) => {
      const last = runs.at(-1);
      let glue = "";
      // Changement de taille ou de police au milieu d'un mot : rien ne sépare « m » de « 2 » dans « m² ».
      // Chiffres posés un par un : leurs places se recouvrent même un peu (« 12,9 »).
      const gap = wi && !t.page.scan ? (w.x0 - line[wi - 1]!.x1) / (w.y1 - w.y0) : 1;
      const near = gap < 0.06 && gap > -0.8;
      if (last && wi) glue = near ? "" : " ";
      else if (last && li) {
        const j = joinLines(last.text, w.text);
        [last.text, glue] = [j.before, j.glue];
      }
      const style = t.styles.get(w)!;
      // L'espace après un mot souligné, barré ou en exposant ne l'est pas.
      const outside =
        glue &&
        ((last?.mark && last.mark !== style.mark) ||
          (last?.lift && !style.lift) ||
          (last?.back && last.back !== style.back));
      if (glue && last && !outside) last.text += glue;
      add(outside ? glue + w.text : w.text, style);
    }),
  );
  return runs;
}

/** Un paragraphe posé dans une colonne qui va de `from` à `to`. */
export function paragraph(lines: PlacedWord[][], from: number, to: number, inTable: boolean, t: Textes): Para {
  const boxes = lines.map(boxOf);
  const all = boxOf(lines.flat());
  const tall = Math.max(...boxes.map((b) => b.y1 - b.y0));
  const pitch = boxes.length > 1 ? median(boxes.slice(1).map((b, i) => b.y0 - boxes[i]!.y0)) : tall;
  const near = (values: number[]) => Math.max(...values) - Math.min(...values) < 2.5;
  const [gapLeft, gapRight] = [all.x0 - from, to - all.x1];
  const rest = boxes.slice(0, -1);
  let align: Align = "left";
  if (boxes.length > 2 && near(rest.map((b) => b.x1)) && near(boxes.slice(1).map((b) => b.x0))) align = "both";
  else if (boxes.length > 1) {
    if (!near(boxes.map((b) => b.x0)))
      align = near(boxes.map((b) => b.x1)) ? "right" : near(boxes.map(cx)) ? "center" : "left";
  } else if (gapLeft > 6 && Math.abs(gapLeft - gapRight) < Math.max(4, (to - from) * 0.03)) align = "center";
  else if (gapLeft > 6 && gapRight < (inTable ? gapLeft / 2 : 4)) align = "right";
  const hang = boxes.length > 1 && align !== "center" && align !== "right" ? boxes[0]!.x0 - boxes[1]!.x0 : 0;
  const free = align === "center" || align === "right";
  const narrowed = align === "center" && boxes.length > 1 && !inTable;
  const text = lines.flat();
  const size = median(text.map((w) => t.styles.get(w)!.size));
  const bold = text.every((w) => t.styles.get(w)!.bold);
  const short = text.map((w) => w.text).join(" ").length < 120 && lines.length < 3;
  return {
    kind: "para",
    runs: runsOf(lines, t),
    align,
    line: Math.max(pitch, tall * 0.95),
    rows: lines.length,
    before: 0,
    // Centré sur plusieurs lignes : il garde sa largeur, à un rien près, et ses retours à la ligne.
    left: free ? (narrowed ? Math.max(0, gapLeft - 4) : 0) : Math.max(0, (boxes[1] ?? all).x0 - from),
    right: align === "both" ? Math.max(0, gapRight) : narrowed ? Math.max(0, gapRight - 4) : 0,
    first: Math.abs(hang) > 2 ? hang : 0,
    title:
      inTable || !short
        ? 0
        : size >= t.usual * 1.45
          ? 1
          : size >= t.usual * 1.18 && (bold || size >= t.usual * 1.3)
            ? 2
            : 0,
    shade: null,
  };
}

/** Pictogramme posé devant ou derrière une ligne : chaque ligne qui a le sien est un élément de liste. */
const iconAt = (b: { y0: number; y1: number }, t: Textes) =>
  t.page.images.find((m) => m.h < 3 * (b.y1 - b.y0) && Math.abs(m.y + m.h / 2 - cy(b)) < 0.5 * (b.y1 - b.y0));

/** Retours à la ligne voulus à coup sûr : le mot suivant tenait au bout de la ligne, et n'y est pas. */
function early(lines: PlacedWord[][], boxes: Box[]) {
  const right = Math.max(...boxes.map((b) => b.x1));
  return lines.slice(1).filter(([next], i) => {
    const a = boxes[i]!;
    return right - a.x1 > next!.x1 - next!.x0 + 0.3 * (a.y1 - a.y0);
  }).length;
}

/**
 * Adresse, titre sur plusieurs lignes : des lignes courtes, de longueurs inégales, alors que la place ne manquait pas.
 * Leurs retours à la ligne sont voulus. Ils le sont aussi quand un autre texte, parti du même bord, va bien plus loin.
 */
function wanted(lines: PlacedWord[][], boxes: Box[], limit: number, { reach }: Textes) {
  const [left, right] = [Math.min(...boxes.map((b) => b.x0)), Math.max(...boxes.map((b) => b.x1))];
  if (limit - right < 0.35 * (limit - left)) return false;
  if (early(lines, boxes) >= 0.5 * (boxes.length - 1)) return true;
  if (boxes.length > 6) return false;
  if (reach.some((b) => Math.abs(b.x0 - left) < 2 && b.x1 <= limit + 2 && b.x1 - right > 0.35 * (limit - left)))
    return true;
  const full = boxes.slice(0, -1).filter((b) => b.x1 - b.x0 > 0.88 * (right - left)).length;
  return full <= (boxes.length - 1) / 2;
}

/** Lignes d'un bloc réparties en paragraphes : puce, retrait, ligne courte, changement de taille ou saut plus grand. */
export function split(lines: PlacedWord[][], limit: number, t: Textes): PlacedWord[][][] {
  if (lines.length < 2) return [lines];
  const boxes = lines.map(boxOf);
  // Lettres toutes de même largeur : du code, un ticket, où chaque ligne compte.
  const typed = lines.every((l) => l.every((w) => /courier|consol|mono|menlo/i.test(t.styles.get(w)!.font)));
  if ((typed && early(lines, boxes)) || (limit && wanted(lines, boxes, limit, t))) return lines.map((l) => [l]);
  const right = Math.max(...boxes.map((b) => b.x1));
  const width = right - Math.min(...boxes.map((b) => b.x0));
  const centered = Math.max(...boxes.map(cx)) - Math.min(...boxes.map(cx)) < 3 && width > 40;
  const pitch = median(boxes.slice(1).map((b, i) => b.y0 - boxes[i]!.y0));
  const out: PlacedWord[][][] = [[lines[0]!]];
  const isBold = (w: PlacedWord) => t.styles.get(w)!.bold;
  const allBold = (l: PlacedWord[]) => l.every(isBold);
  for (let i = 1; i < lines.length; i++) {
    const [a, b, line] = [boxes[i - 1]!, boxes[i]!, lines[i]!];
    const room = right - a.x1;
    const next = line[0]!.x1 - line[0]!.x0;
    const size = (l: PlacedWord[]) => median(l.map((w) => t.styles.get(w)!.size));
    const starts =
      PICTOS.test(line[0]!.text) ||
      (iconAt(b, t) && iconAt(b, t) !== iconAt(a, t)) ||
      (room > next + 0.06 * width && !centered) ||
      (b.x0 - a.x0 > 6 && !centered && !PICTOS.test(out.at(-1)![0]![0]!.text) && Math.abs(b.x1 - a.x1) > 2.5) ||
      Math.abs(size(line) - size(lines[i - 1]!)) > 1 ||
      // Nom d'un plat en gras, puis sa description.
      (allBold(line) !== allBold(lines[i - 1]!) && (allBold(line) || !line.some(isBold))) ||
      b.y0 - a.y0 > pitch * 1.35;
    if (starts) out.push([line]);
    else out.at(-1)!.push(line);
  }
  return out;
}
