/**
 * Reconnaissance de texte locale et gratuite : Tesseract 5 (paquets Debian `tesseract-ocr`, `tesseract-ocr-fra`) et
 * Poppler (`poppler-utils`) pour les PDF, installés dans l'image du serveur. Aucun service externe, aucune clé, aucun coût.
 * Transport simulé (ALTAIR_OCR_TRANSPORT=mock, tests et e2e) : le texte placé après le marqueur « ALTAIR-OCR: » dans le
 * fichier est renvoyé tel quel, sinon un texte vide.
 */
import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { logged } from "@/lib/fallback";

export class OcrError extends Error {}
export type OcrMime = "image/jpeg" | "image/png" | "image/webp" | "application/pdf";

/** Pages d'un PDF lues au plus (un BL tient sur une ou deux pages). */
export const OCR_MAX_PAGES = 3;
const TIMEOUT_MS = 90_000;

/**
 * PERF-23 (audit performance du 19/12/2026) : une seule lecture à la fois par copie du serveur, sur un seul cœur
 * (`OMP_THREAD_LIMIT=1`), les suivantes attendent leur tour. Cinq bons envoyés ensemble ne prennent plus tout le
 * processeur pendant le service ; au-delà de OCR_MAX_WAITING en attente, la lecture est refusée avec un message clair.
 */
export const OCR_MAX_WAITING = 6;
let busy = false;
const waiting: (() => void)[] = [];
export async function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  if (busy) {
    if (waiting.length >= OCR_MAX_WAITING)
      throw new OcrError("Beaucoup de documents sont en cours de lecture : réessayez dans une minute.");
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  busy = true;
  try {
    return await job();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else busy = false;
  }
}

function run(cmd: string, args: string[], input?: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      cmd,
      args,
      {
        timeout: TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
        encoding: "utf8",
        env: { ...process.env, OMP_THREAD_LIMIT: "1" },
      },
      (err, stdout) => {
        if (err) {
          const code = (err as NodeJS.ErrnoException).code;
          reject(
            code === "ENOENT"
              ? new OcrError("Lecture locale indisponible : Tesseract n'est pas installé sur ce serveur.")
              : new OcrError("La lecture du document a échoué : reprenez une photo plus nette."),
          );
          return;
        }
        resolve(stdout);
      },
    );
    if (input) child.stdin?.end(input);
  });
}

const tesseract = (file: string) =>
  run("tesseract", [file, "stdout", "-l", "fra+eng", "--psm", "6", "-c", "preserve_interword_spaces=1"]);

/** Texte d'une photo ou d'un PDF (texte du PDF s'il en contient, sinon pages converties en images puis lues). */
export async function ocrDocument(bytes: Uint8Array, mime: OcrMime): Promise<string> {
  if (process.env.ALTAIR_OCR_TRANSPORT !== "mock") return oneAtATime(() => ocrNow(bytes, mime));
  return ocrNow(bytes, mime);
}

async function ocrNow(bytes: Uint8Array, mime: OcrMime): Promise<string> {
  if (process.env.ALTAIR_OCR_TRANSPORT === "mock") {
    const s = Buffer.from(bytes).toString("latin1");
    const i = s.indexOf("ALTAIR-OCR:");
    return i >= 0 ? Buffer.from(s.slice(i + 11), "latin1").toString("utf8") : "";
  }
  const dir = await mkdtemp(join(tmpdir(), "altair-ocr-"));
  try {
    const ext =
      mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
    const src = join(dir, `doc.${ext}`);
    await writeFile(src, bytes);
    if (mime !== "application/pdf") return await tesseract(src);
    // PDF produit par un logiciel : le texte est déjà dedans, mise en page conservée.
    const text = await run("pdftotext", ["-layout", "-l", String(OCR_MAX_PAGES), src, "-"]).catch(
      logged("tesseract", ""),
    );
    if (/[a-z]{3}.*\d/i.test(text)) return text;
    // PDF scanné : pages en images (200 dpi), puis OCR.
    await run("pdftoppm", ["-r", "200", "-png", "-f", "1", "-l", String(OCR_MAX_PAGES), src, join(dir, "page")]);
    const pages = (await readdir(dir)).filter((f) => f.startsWith("page") && f.endsWith(".png")).sort();
    let out = "";
    for (const p of pages) out += `${await tesseract(join(dir, p))}\n`;
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Le serveur sait-il lire localement ? (affichage des réglages ; le transport simulé compte comme disponible). */
export async function ocrAvailable(): Promise<boolean> {
  if (process.env.ALTAIR_OCR_TRANSPORT === "mock") return true;
  try {
    await run("tesseract", ["--version"]);
    return true;
  } catch {
    return false;
  }
}
