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
import { bareWords, reducedGray, unreadLines } from "./ocr-unread";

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
        const thousands = after > 0.1 * s.h && /^\d{3}(?:[.,]|$)/.test(text);
        return after > s.h || thousands || b.x + b.w < s.x - s.h;
      })
    );
  });
}

/** Nombres courts oubliés par la lecture `words` d'une image, à leur place. */
export async function loneFigures(dir: string, path: string, words: OcrWord[], page: number): Promise<OcrWord[]> {
  const img = await loadImageSafe(await readFile(path)).catch(() => null);
  if (!img) return [];
  const { gray, w, h } = await reducedGray(img, STUDY_WIDTH);
  const known = words.map(({ box: b }) => ({
    x0: b.x / img.width,
    y0: b.y / img.height,
    x1: (b.x + b.w) / img.width,
    y1: (b.y + b.h) / img.height,
  }));
  const spots = unreadLines(bareWords(gray, w, h), w, h, known, 0.25).map((b) => ({
    x: b.x0 * img.width,
    y: b.y0 * img.height,
    w: (b.x1 - b.x0) * img.width,
    h: (b.y1 - b.y0) * img.height,
  }));
  const { createCanvas } = await import("@napi-rs/canvas");
  const found: OcrWord[] = [];
  const file = join(dir, `chiffre-${randomUUID()}.png`);
  const kept = figureSpots(spots, words);
  for (const s of kept.length > MOST ? [] : kept) {
    const zoom = TALL / s.h;
    const edge = 0.15 * s.h;
    const c = createCanvas(Math.round(s.w * zoom) + 2 * MARGIN, TALL + 2 * MARGIN);
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = "high";
    const [from, size] = [MARGIN - edge * zoom, (v: number) => v + 2 * edge];
    g.drawImage(img, s.x - edge, s.y - edge, size(s.w), size(s.h), from, from, size(s.w) * zoom, size(s.h) * zoom);
    await writeFile(file, await c.encode("png"));
    const r = await runEngine("tesseract", [file, "stdout", "-l", "eng", "--psm", "10", "tsv"], { cwd: dir });
    const seen = r.stdout
      .toString("utf8")
      .split("\n")
      .map((l) => l.split("\t"))
      .filter((l) => l[0] === "5" && l[11]?.trim());
    const [text, conf] = [seen[0]?.[11]?.trim() ?? "", Number(seen[0]?.[10])];
    if (seen.length === 1 && /^\d{1,3}$/.test(text) && conf >= CERTAIN)
      found.push({ text, conf: Math.round(conf), page, line: 0, box: s, alone: true });
  }
  await rm(file, { force: true });
  return found;
}
