/**
 * AltairPDF : quantité seule dans sa case, « 7 » par exemple. Tesseract saute un caractère isolé quand il lit une page ; montré
 * seul et agrandi, il le reconnaît. Seuls des chiffres lus avec certitude sont gardés : rien n'est deviné. Serveur seulement.
 */
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { loadImageSafe } from "@/lib/images/safe-image";
import { runEngine } from "./exec";
import type { OcrWord } from "./helpers";
import { bareWords, GUESSED, reducedGray, unreadLines } from "./ocr-unread";

type Frame = OcrWord["box"];

/** Largeur où la page est étudiée : un chiffre y fait encore une dizaine de points de haut. */
const STUDY_WIDTH = 840;
/** Au-delà, ce ne sont plus des quantités oubliées mais une trame ou un dessin. */
const MOST = 60;
/** Confiance exigée d'un chiffre lu seul, sans mot autour pour le confirmer. */
const CERTAIN = 90;
/** Hauteur donnée au chiffre montré à Tesseract, et blanc laissé autour. */
const [TALL, MARGIN] = [40, 20];
/**
 * Le même chiffre se lit à une taille et pas à une autre (« 17 » donne « Af » à 40 points, « 17 » à 32). Une seconde lecture,
 * chiffres seulement, en montre deux autres : elle est crue si aucune des trois ne la contredit.
 */
const AGAIN = [
  { tall: 32, margin: 20 },
  { tall: 60, margin: 30 },
];
const [AGREED, CONTRARY] = [80, 60];
/** Montants regardés au plus dans une page. */
const MOST_AMOUNTS = 2000;
/** Relus au plus : au-delà, ce sont des taches. */
const MOST_AGAIN = 30;
/** Un signe reconnu avec cette confiance n'est pas un chiffre mal lu : « € », « Qté ». */
const NOT_FIGURE = 75;
/** Confiance exigée d'un mot sans chiffre posé là où seraient des milliers. */
const SIGN = 80;
const NOT_A_DIGIT = /[€$£%&@#*+=]|\p{L}{2}/u;
const FIGURE = /^\d{1,3}$/;
/** Fin d'un montant dont les milliers sont devant : « 963,75 ». */
const THOUSANDS = /^\d{3}(?:[.,]|$)/;

/** Nombre retenu parmi les lectures d'une même tache, `null` si elles se contredisent ou n'en sont pas sûres. Règle pure. */
export function agreedFigure(reads: { text: string; conf: number }[]): { text: string; conf: number } | null {
  const [best, ...rest] = reads.filter((r) => FIGURE.test(r.text)).sort((a, b) => b.conf - a.conf);
  if (!best || best.conf < AGREED) return null;
  return rest.some((r) => r.text !== best.text && r.conf >= CONTRARY) ? null : best;
}

/**
 * Taches qui peuvent être un nombre court oublié : sur la ligne d'un mot lu, de la même hauteur, et loin de tout mot. Collée à
 * un montant, une tache est son « € », ou un chiffre déjà lu avec lui ; mais devant « 963,75 », c'est le « 24 » des milliers,
 * et sans lui le montant serait faux. Règle pure.
 */
export function figureSpots(spots: Frame[], words: OcrWord[]): Frame[] {
  const read = words.filter((w) => /[\p{L}\d]/u.test(w.text));
  return spots.filter((s) => {
    const middle = s.y + s.h / 2;
    const inLine = read.filter(({ box: b }) => middle > b.y && middle < b.y + b.h);
    return (
      s.w < 1.7 * s.h &&
      inLine.some((w) => w.conf >= 80 && w.box.h > 0.6 * s.h && w.box.h < 1.8 * s.h) &&
      inLine.every(({ box: b, text }) => {
        const after = b.x - s.x - s.w;
        const thousands = after > 0.1 * s.h && THOUSANDS.test(text);
        return after > s.h || thousands || b.x + b.w < s.x - s.h;
      })
    );
  });
}

/**
 * Encre juste devant un montant qui commence par trois chiffres, là où seraient ses milliers, sans mot sûr pour la dire ; `null`
 * s'il n'y en a pas. `bare` : page réduite de `w` points de large, sans ses traits ; `per` : points de l'image par point réduit.
 */
export function inkBefore(
  { box: b }: OcrWord,
  believed: OcrWord[],
  { bare, w, per }: { bare: Uint8Array; w: number; per: number },
): Frame | null {
  const [from, to] = [b.x - 1.9 * b.h, b.x - 0.08 * b.h];
  const read = believed.some(({ box: o }) => {
    const middle = o.y + o.h / 2;
    return middle > b.y && middle < b.y + b.h && o.x + o.w > from && o.x < b.x - 0.3 * b.h;
  });
  if (read) return null;
  let [x0, x1, y0, y1] = [Infinity, -1, Infinity, -1];
  const [top, foot] = [
    Math.max(0, Math.round(b.y / per)),
    Math.min(bare.length / w - 1, Math.round((b.y + b.h) / per)),
  ];
  for (let y = top; y <= foot; y++)
    for (let x = Math.max(0, Math.ceil(from / per)); x <= Math.min(w - 1, Math.floor(to / per)); x++) {
      if (bare[y * w + x]) continue;
      [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x + 1), Math.min(y0, y), Math.max(y1, y + 1)];
    }
  // Un tiret, un point ou une poussière n'a pas la hauteur d'un chiffre ; plus loin que l'espace des milliers, c'est autre chose.
  if (y1 - y0 < (0.55 * b.h) / per || x1 - x0 < (0.15 * b.h) / per || b.x - x1 * per > 0.9 * b.h) return null;
  return { x: x0 * per, y: y0 * per, w: (x1 - x0) * per, h: (y1 - y0) * per };
}

/** Montants de même forme à comparer, et largeur au-delà de laquelle l'un d'eux cache autre chose. */
const [SAME_SHAPE, WIDER] = [4, 1.18];

/**
 * Montants bien plus larges que les autres de même forme : « 970,58 » lu dans le cadre de « 2 970,58 ». Le chiffre avalé est
 * au début du cadre. Règle pure.
 */
export function swallowed(words: OcrWord[]): { word: OcrWord; spot: Frame }[] {
  const amounts = words.filter((w) => /^\d{3}[.,]\d{2}$/.test(w.text));
  if (amounts.length < SAME_SHAPE) return [];
  const wide = (w: OcrWord) => w.box.w / w.box.h;
  const ratios = amounts.map(wide).sort((a, b) => a - b);
  const heights = amounts.map((w) => w.box.h).sort((a, b) => a - b);
  const [usual, high] = [ratios[Math.floor(ratios.length / 3)]!, heights[heights.length >> 1]!];
  return amounts
    .filter((w) => Math.abs(w.box.h - high) < 0.2 * high && w.box.w > WIDER * usual * high)
    .map((word) => ({ word, spot: { ...word.box, w: word.box.w - usual * high } }));
}

/** Nombres courts oubliés par la lecture `words` d'une image, à leur place. */
export async function loneFigures(dir: string, path: string, words: OcrWord[], page: number): Promise<OcrWord[]> {
  const img = await loadImageSafe(await readFile(path)).catch(() => null);
  if (!img) return [];
  const { gray, w, h } = await reducedGray(img, Math.round(STUDY_WIDTH * Math.max(1, img.width / img.height)));
  // Un gribouillis lu à la place d'un chiffre (« ~ ») ne le cache pas : sa place est regardée comme non lue.
  const believed = words.filter((w) => w.conf >= GUESSED);
  const known = believed.map(({ box: b }) => ({
    x0: b.x / img.width,
    y0: b.y / img.height,
    x1: (b.x + b.w) / img.width,
    y1: (b.y + b.h) / img.height,
  }));
  const bare = bareWords(gray, w, h);
  const spots = unreadLines(bare, w, h, known, 0.25).map((b) => ({
    x: b.x0 * img.width,
    y: b.y0 * img.height,
    w: (b.x1 - b.x0) * img.width,
    h: (b.y1 - b.y0) * img.height,
  }));
  const { createCanvas } = await import("@napi-rs/canvas");
  const found: OcrWord[] = [];
  const file = join(dir, `chiffre-${randomUUID()}.png`);
  const show = async (s: Frame, { tall, margin }: (typeof AGAIN)[number], only: string[]) => {
    const zoom = tall / s.h;
    const edge = 0.15 * s.h;
    const c = createCanvas(Math.round(s.w * zoom) + 2 * margin, tall + 2 * margin);
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = "high";
    const [from, size] = [margin - edge * zoom, (v: number) => v + 2 * edge];
    g.drawImage(img, s.x - edge, s.y - edge, size(s.w), size(s.h), from, from, size(s.w) * zoom, size(s.h) * zoom);
    await writeFile(file, await c.encode("png"));
    const r = await runEngine("tesseract", [file, "stdout", "-l", "eng", ...only, "tsv"], { cwd: dir });
    const seen = r.stdout
      .toString("utf8")
      .split("\n")
      .map((l) => l.split("\t"))
      .filter((l) => l[0] === "5" && l[11]?.trim());
    return seen.length === 1 ? { text: seen[0]![11]!.trim(), conf: Number(seen[0]![10]) } : { text: "", conf: 0 };
  };
  const kept = figureSpots(spots, believed);
  let again = 0;
  const read = async (s: Frame) => {
    const first = await show(s, { tall: TALL, margin: MARGIN }, ["--psm", "10"]);
    if (FIGURE.test(first.text) && first.conf >= CERTAIN) return first;
    // Une lettre seule est souvent un chiffre mal reconnu : seuls un mot ou une devise disent que ce n'en est pas un.
    if (first.conf >= NOT_FIGURE && NOT_A_DIGIT.test(first.text)) return "autre" as const;
    if (again++ >= MOST_AGAIN) return null;
    const reads = [first];
    for (const size of AGAIN)
      reads.push(await show(s, size, ["--psm", "7", "-c", "tessedit_char_whitelist=0123456789"]));
    return agreedFigure(reads);
  };
  const keep = (sure: { text: string; conf: number }, box: Frame) =>
    found.push({ text: sure.text, conf: Math.round(sure.conf), page, line: 0, box, alone: true });
  for (const s of kept.length > MOST ? [] : kept) {
    const sure = await read(s);
    if (sure === "autre") continue;
    if (sure) keep(sure, s);
    else markHeadless(s, words);
  }
  for (const { word, spot } of swallowed(words).slice(0, MOST_AGAIN)) {
    const sure = await read(spot);
    if (sure === "autre") continue;
    if (sure) {
      keep(sure, { ...spot, w: 0.8 * spot.w });
      word.box = { ...word.box, x: word.box.x + spot.w, w: word.box.w - spot.w };
    } else word.headless = true;
  }
  // « BB », lu sans certitude à la place d'un « 4 », ne dit rien des milliers.
  const said = believed.filter((v) => /\d/.test(v.text) || v.conf >= SIGN);
  // Dernier regard : rien ne doit rester devant un montant sans avoir été lu ou signalé.
  for (const word of words.filter((v) => !v.headless && THOUSANDS.test(v.text)).slice(0, MOST_AMOUNTS)) {
    const spot = inkBefore(word, [...said, ...found], { bare, w, per: img.width / w });
    if (!spot) continue;
    const sure = await read(spot);
    if (sure === "autre") continue;
    if (sure) keep(sure, spot);
    else word.headless = true;
  }
  await rm(file, { force: true });
  return found;
}

/** Des milliers vus mais illisibles : le montant qui les suit serait faux sans que rien ne le dise. */
function markHeadless(s: Frame, words: OcrWord[]) {
  const middle = s.y + s.h / 2;
  const next = words.find(({ box: b, text }) => {
    const after = b.x - s.x - s.w;
    return after > 0.1 * s.h && after <= s.h && middle > b.y && middle < b.y + b.h && THOUSANDS.test(text);
  });
  if (next) next.headless = true;
}
