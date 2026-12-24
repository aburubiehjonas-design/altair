/**
 * Reconnaissance de texte locale et gratuite : Tesseract 5 (paquets Debian `tesseract-ocr`, `tesseract-ocr-fra`) et
 * Poppler (`poppler-utils`) pour les PDF, installés dans l'image du serveur. Aucun service externe, aucune clé, aucun coût.
 * Transport simulé (ALTAIR_OCR_TRANSPORT=mock, tests et e2e) : le texte placé après le marqueur « ALTAIR-OCR: » dans le
 * fichier est renvoyé tel quel, sinon un texte vide.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { logged } from "@/lib/fallback";
import { safeToDecode } from "@/lib/images/safe-image";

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

/**
 * Audit cyber du 20/12/2026 (CX-07) : Tesseract et Poppler lisent des fichiers envoyés par les utilisateurs. Chaque
 * lecture tourne avec un plafond de mémoire (1 Go) et de processeur (60 s) quand `prlimit` est présent, et sans les
 * variables du serveur : un fichier piégé qui ferait dérailler un de ces programmes ne verrait ni la clé de
 * chiffrement, ni l'adresse de la base, ni aucun secret.
 */
const PRLIMIT = ["/usr/bin/prlimit", "/bin/prlimit"].find((p) => existsSync(p)) ?? null;
export const OCR_MAX_MEMORY_BYTES = 1024 * 1024 * 1024;
export const OCR_MAX_CPU_SECONDS = 60;
export function ocrChildEnv(env: Record<string, string | undefined> = process.env): NodeJS.ProcessEnv {
  return {
    NODE_ENV: (env.NODE_ENV ?? "production") as NodeJS.ProcessEnv["NODE_ENV"],
    PATH: env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    LANG: "C.UTF-8",
    OMP_THREAD_LIMIT: "1",
    ...(env.TESSDATA_PREFIX ? { TESSDATA_PREFIX: env.TESSDATA_PREFIX } : {}),
  };
}

function run(cmd: string, args: string[], input?: Buffer): Promise<string> {
  const [bin, argv] = PRLIMIT
    ? [PRLIMIT, [`--as=${OCR_MAX_MEMORY_BYTES}`, `--cpu=${OCR_MAX_CPU_SECONDS}`, "--", cmd, ...args]]
    : [cmd, args];
  return new Promise((resolve, reject) => {
    const child = execFile(
      bin,
      argv,
      {
        timeout: TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
        encoding: "utf8",
        killSignal: "SIGKILL",
        env: ocrChildEnv(),
      },
      (err, stdout) => {
        if (err) {
          const code = (err as NodeJS.ErrnoException).code as unknown;
          // Programme absent : ENOENT en direct, code 127 derrière prlimit (« failed to execute »).
          reject(
            code === "ENOENT" || code === 127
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
    // Image trop grande une fois décodée (une photo de 246 Ko peut faire 45 000 × 45 000 pixels) : refusée sans lecture.
    if (mime !== "application/pdf") {
      if (!safeToDecode(bytes)) throw new OcrError("Image trop grande pour être lue : reprenez une photo du bon.");
      return await tesseract(src);
    }
    // PDF produit par un logiciel : le texte est déjà dedans, mise en page conservée.
    const text = await run("pdftotext", ["-layout", "-l", String(OCR_MAX_PAGES), src, "-"]).catch(
      logged("tesseract", ""),
    );
    if (/[a-z]{3}.*\d/i.test(text)) return text;
    // PDF scanné : pages en images (2 400 pixels pour le grand côté, soit ~200 dpi pour un A4), puis OCR. Taille bornée
    // quelle que soit la page déclarée par le PDF (une page de 5 m de côté à 200 dpi = 40 000 × 40 000 pixels).
    // TIFF et non PNG : Poppler compresse le PNG au maximum, jusqu'à 16 s par page scannée.
    await run("pdftoppm", [
      "-scale-to",
      "2400",
      "-tiff",
      "-f",
      "1",
      "-l",
      String(OCR_MAX_PAGES),
      src,
      join(dir, "page"),
    ]);
    const pages = (await readdir(dir)).filter((f) => f.startsWith("page") && f.endsWith(".tif")).sort();
    let out = "";
    for (const p of pages) out += `${await tesseract(join(dir, p))}\n`;
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Réponse de Tesseract sur le sens de la page : degrés à tourner dans le sens des aiguilles, null si droite ou incertaine. */
export function turnFromOsd(osd: string): 90 | 180 | 270 | null {
  const turn = osd.match(/^Rotate:\s*(90|180|270)\s*$/m)?.[1];
  const sure = Number.parseInt(osd.match(/^Orientation confidence:\s*(\d+)/m)?.[1] ?? "0", 10);
  return turn && sure >= 2 ? (Number.parseInt(turn, 10) as 90 | 180 | 270) : null;
}

/** Photo prise de travers ou à l'envers : de combien la tourner pour la lire. Ne lève jamais d'erreur (null = on ne sait pas). */
export async function photoTurn(bytes: Uint8Array, mime: OcrMime): Promise<90 | 180 | 270 | null> {
  if (mime === "application/pdf" || process.env.ALTAIR_OCR_TRANSPORT === "mock" || !safeToDecode(bytes)) return null;
  return oneAtATime(async () => {
    const dir = await mkdtemp(join(tmpdir(), "altair-ocr-"));
    try {
      const src = join(dir, "photo");
      await writeFile(src, bytes);
      return turnFromOsd(await run("tesseract", [src, "stdout", "--psm", "0", "--dpi", "150"]));
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }).catch(() => null);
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
