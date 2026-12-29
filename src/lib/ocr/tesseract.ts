/**
 * Reconnaissance de texte locale et gratuite : Tesseract 5 (paquets Debian `tesseract-ocr`, `tesseract-ocr-fra`) et
 * Poppler (`poppler-utils`) pour les PDF, installés dans l'image du serveur. Aucun service externe, aucune clé, aucun coût.
 * Transport simulé (ALTAIR_OCR_TRANSPORT=mock, tests et e2e) : le texte placé après le marqueur « ALTAIR-OCR: » dans le
 * fichier est renvoyé tel quel, sinon un texte vide.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { constants, setPriority } from "node:os";
import { join } from "node:path";
import { logged } from "@/lib/fallback";
import { souffleur } from "@/lib/web/souffleur";
import { chacunSonTour } from "@/lib/files/chacun-son-tour";
import { dossierTravail } from "@/lib/files/dossier-partage";
import { loadImageSafe, readImageHeader, safeToDecode } from "@/lib/images/safe-image";
import { parEtapes } from "@/lib/imports/par-etapes";
import { etapesAuNet, etapesSansTraits, versPgm, type Gris } from "@/lib/ocr/sans-traits";
import { readPnm } from "@/lib/pdf-engine/page-raster";
import { imageLooksWhole } from "@/lib/social/rules";

export class OcrError extends Error {}
export type OcrMime = "image/jpeg" | "image/png" | "image/webp" | "application/pdf";

/** Pages d'un PDF lues au plus (un BL tient sur une ou deux pages). */
export const OCR_MAX_PAGES = 3;
const TIMEOUT_MS = 90_000;

/**
 * PERF-23 (audit performance du 19/12/2026) : une seule lecture à la fois par copie du serveur, sur un seul cœur
 * (`OMP_THREAD_LIMIT=1`), les suivantes attendent leur tour. Cinq bons envoyés ensemble ne prennent plus tout le
 * processeur pendant le service ; au-delà de OCR_MAX_WAITING en attente pour un même restaurant, la lecture est refusée
 * avec un message clair. Chaque restaurant passe à son tour (C13-126) : la file était commune, un seul qui envoyait beaucoup
 * de photos faisait refuser celles de tous les autres.
 */
export const OCR_MAX_WAITING = 6;
/** Tous restaurants réunis : chaque lecture en attente garde son fichier en mémoire. */
export const OCR_MAX_WAITING_ALL = 24;
const tour = chacunSonTour({
  chacun: OCR_MAX_WAITING,
  tous: OCR_MAX_WAITING_ALL,
  refus: () => new OcrError("Beaucoup de documents sont en cours de lecture : réessayez dans une minute."),
});
export const oneAtATime = <T>(job: () => Promise<T>, who?: string): Promise<T> => tour(job, { who });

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

/** Texte déjà présent dans un PDF de trois pages : lu en moins d'une seconde ; au-delà, la page est lue comme une image. */
const PDF_TEXT_CPU_SECONDS = 15;
/** Texte de trois pages au plus : un tarif très serré en compte quelques dizaines de milliers. */
const PDF_TEXT_MAX = 1_000_000;

/**
 * Une ligne porte un mot puis un chiffre : le PDF contient son texte. Chaque ligne est lue une seule fois ; une seule expression
 * la relisait depuis chaque lettre (C13-103).
 */
export function hasWordThenDigit(text: string): boolean {
  return text.split("\n").some((line) => {
    const word = line.search(/[a-z]{3}/i);
    return word >= 0 && /\d/.test(line.slice(word + 3));
  });
}

function run(cmd: string, args: string[], input?: Buffer, cpu = OCR_MAX_CPU_SECONDS): Promise<string> {
  const [bin, argv] = PRLIMIT
    ? [PRLIMIT, [`--as=${OCR_MAX_MEMORY_BYTES}`, `--cpu=${cpu}`, "--", cmd, ...args]]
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
    // Les pages passent d'abord : une lecture n'utilise que le processeur laissé libre (C10-155).
    try {
      if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_LOW);
    } catch {
      // Programme déjà terminé, ou système qui refuse : la lecture continue à la priorité ordinaire.
    }
    if (input) child.stdin?.end(input);
  });
}

const tesseract = (file: string, columns = false) =>
  run("tesseract", [
    file,
    "stdout",
    "-l",
    "fra+eng",
    "--psm",
    columns ? "4" : "6",
    "-c",
    "preserve_interword_spaces=1",
  ]);

/**
 * Grand côté, en points, d'une photo préparée pour la lecture. Sur une photo de téléphone, les caractères d'un bon font 20 points
 * de haut : Tesseract y perdait les virgules (« 5,000 kg » lu « 5000 kg »). Agrandie, la même photo se lit trois fois mieux.
 */
const READ_SIDE = 3000;

/**
 * Façon de lire : le document tel quel ; agrandi ; agrandi et sans les traits du tableau ; agrandi, colonne par colonne
 * (tableau aux colonnes écartées).
 */
export type Reading = "tel quel" | "agrandi" | "sans traits" | "colonnes";

/** Photo décodée en gris, remise au net et à la bonne taille (agrandie deux fois au plus). */
async function grayPhoto(bytes: Uint8Array): Promise<Gris> {
  // Une photo coupée ferait planter tout le serveur au décodage, sans erreur rattrapable.
  if (!imageLooksWhole(bytes)) throw new OcrError("Photo incomplète : reprenez la photo du document.");
  const image = await loadImageSafe(bytes);
  const { createCanvas } = await import("@napi-rs/canvas");
  const k = Math.min(2, READ_SIDE / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * k)),
    height = Math.max(1, Math.round(image.height * k));
  const c = createCanvas(width, height).getContext("2d");
  c.fillStyle = "#fff";
  c.fillRect(0, 0, width, height);
  c.imageSmoothingQuality = "high";
  c.drawImage(image, 0, 0, width, height);
  const data = new Uint8Array(width * height);
  const souffle = souffleur(PAUSE);
  // Par bandes : la photo entière d'un coup arrêtait toutes les pages un quart de seconde.
  for (let y = 0; y < height; y += STRIP) {
    const lines = Math.min(STRIP, height - y);
    const rgba = c.getImageData(0, y, width, lines).data;
    const start = y * width;
    for (let i = 0; i < lines * width; i++)
      data[start + i] = (rgba[4 * i]! * 77 + rgba[4 * i + 1]! * 150 + rgba[4 * i + 2]! * 29) >> 8;
    await souffle();
  }
  return parEtapes(etapesAuNet({ width, height, data }, Math.max(1, Math.round(1.5 * k))), PAUSE);
}
const STRIP = 64;
/** Millisecondes de calcul entre deux pauses : les pages des autres personnes ne doivent presque pas le sentir. */
const PAUSE = 3;

/** Photo préparée une seule fois pour toutes les lectures d'un même document (C10-155). */
type Prepared = { gray?: Promise<Gris> };

/** Texte d'une photo ou d'un PDF (texte du PDF s'il en contient, sinon pages converties en images puis lues). */
export async function ocrDocument(
  bytes: Uint8Array,
  mime: OcrMime,
  how: Reading = "tel quel",
  prepared: Prepared = {},
): Promise<string> {
  if (process.env.ALTAIR_OCR_TRANSPORT !== "mock") return oneAtATime(() => ocrNow(bytes, mime, how, prepared));
  return ocrNow(bytes, mime, how, prepared);
}

async function ocrNow(bytes: Uint8Array, mime: OcrMime, how: Reading, prepared: Prepared): Promise<string> {
  if (process.env.ALTAIR_OCR_TRANSPORT === "mock") {
    const s = Buffer.from(bytes).toString("latin1");
    const i = s.indexOf("ALTAIR-OCR:");
    return i >= 0 ? Buffer.from(s.slice(i + 11), "latin1").toString("utf8") : "";
  }
  const dir = await mkdtemp(join(dossierTravail(), "altair-ocr-"));
  try {
    const ext =
      mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
    const src = join(dir, `doc.${ext}`);
    await writeFile(src, bytes);
    // Image trop grande une fois décodée (une photo de 246 Ko peut faire 45 000 × 45 000 pixels) : refusée sans lecture.
    if (mime !== "application/pdf") {
      if (!readImageHeader(bytes))
        throw new OcrError(
          "Ce fichier n'est pas une image lisible : choisissez une photo JPEG, PNG ou WebP, ou un PDF.",
        );
      if (!safeToDecode(bytes)) throw new OcrError("Image trop grande pour être lue : reprenez une photo du bon.");
      if (how === "tel quel") return await tesseract(src);
      const page = join(dir, "propre.pgm");
      const gray = await (prepared.gray ??= grayPhoto(bytes));
      await writeFile(page, versPgm(how === "sans traits" ? await parEtapes(etapesSansTraits(gray), PAUSE) : gray));
      return await tesseract(page, how === "colonnes");
    }
    // PDF produit par un logiciel : le texte est déjà dedans, mise en page conservée.
    const text = await run(
      "pdftotext",
      ["-layout", "-l", String(OCR_MAX_PAGES), src, "-"],
      undefined,
      PDF_TEXT_CPU_SECONDS,
    ).catch(logged("tesseract", ""));
    if (text.length <= PDF_TEXT_MAX && hasWordThenDigit(text)) return text;
    const clean = how === "sans traits";
    // PDF scanné : pages en images (2 400 pixels pour le grand côté, soit ~200 dpi pour un A4), puis OCR. Taille bornée
    // quelle que soit la page déclarée par le PDF (une page de 5 m de côté à 200 dpi = 40 000 × 40 000 pixels).
    // TIFF (PGM pour une page à remettre au propre) et non PNG : Poppler compresse le PNG au maximum, jusqu'à 16 s par page scannée.
    await run("pdftoppm", [
      "-scale-to",
      "2400",
      clean ? "-gray" : "-tiff",
      "-f",
      "1",
      "-l",
      String(OCR_MAX_PAGES),
      src,
      join(dir, "page"),
    ]);
    const pages = (await readdir(dir)).filter((f) => f.startsWith("page") && /\.(?:tif|pgm)$/.test(f)).sort();
    let out = "";
    for (const p of clean ? pages : []) {
      const gray = readPnm(await readFile(join(dir, p)));
      if (gray?.per === 1) await writeFile(join(dir, p), versPgm(await parEtapes(etapesSansTraits(gray), PAUSE)));
    }
    for (const p of pages) out += `${await tesseract(join(dir, p), how === "colonnes")}\n`;
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Lectures successives du même document, jusqu'à ce que `enough` soit atteint : agrandi, sans les traits du tableau, puis
 * colonne par colonne. Seul l'échec de toutes les lectures est une erreur.
 */
export async function ocrReadings(
  bytes: Uint8Array,
  mime: OcrMime,
  enough: (texts: readonly string[]) => boolean,
): Promise<string[]> {
  // Photo que la mise à la taille refuse (format rare) : lue telle quelle, comme avant.
  const prepared: Prepared = {};
  const texts = [await ocrDocument(bytes, mime, "agrandi", prepared).catch(() => ocrDocument(bytes, mime))];
  for (const how of ["sans traits", "colonnes"] as const) {
    if (enough(texts)) break;
    const more = await ocrDocument(bytes, mime, how, prepared).catch(logged("lecture-suivante", ""));
    if (more) texts.push(more);
  }
  return texts;
}

/** La lecture au meilleur `score`. À score égal, la première est gardée. */
const bestOf = (texts: readonly string[], score: (text: string) => number): string =>
  texts.reduce((best, t) => (score(t) > score(best) ? t : best));

/**
 * Toutes les lectures du même document, deux à la fois (C10-155) : la personne attend l'aperçu devant son écran, et ces lectures
 * l'une après l'autre prenaient jusqu'à huit secondes. Une seule place dans la file pour l'ensemble : un seul document à la
 * fois par copie du serveur, comme avant. Même résultat que `ocrBest` quand rien ne suffit à s'arrêter.
 */
export async function ocrBestOfAll(bytes: Uint8Array, mime: OcrMime, score: (text: string) => number): Promise<string> {
  const prepared: Prepared = {};
  const read = (how: Reading) => ocrNow(bytes, mime, how, prepared);
  const job = async () => {
    const again = (how: Reading) => read(how).catch(logged("lecture-suivante", ""));
    const [first, clean] = await Promise.all([
      read("agrandi")
        .catch(() => read("tel quel"))
        // Lecture colonne par colonne à la suite de la première, sur la photo déjà préparée ; inutile pour un scan de PDF.
        .then(async (text) => [text, mime === "application/pdf" ? "" : await again("colonnes")]),
      again("sans traits"),
    ]);
    return bestOf([first[0]!, clean, first[1]!], score);
  };
  return process.env.ALTAIR_OCR_TRANSPORT === "mock" ? job() : oneAtATime(job);
}

/** La lecture au meilleur `score` ; on ne relit que si `sufficient` n'est pas atteint. */
export async function ocrBest(
  bytes: Uint8Array,
  mime: OcrMime,
  score: (text: string) => number,
  sufficient: number,
): Promise<string> {
  // Un scan de plusieurs pages est déjà à la bonne taille : deux lectures suffisent, la troisième ferait attendre pour rien.
  const most = mime === "application/pdf" ? 2 : 3;
  const texts = await ocrReadings(
    bytes,
    mime,
    (all) => all.length >= most || Math.max(...all.map(score)) >= sufficient,
  );
  return bestOf(texts, score);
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
    const dir = await mkdtemp(join(dossierTravail(), "altair-ocr-"));
    try {
      const src = join(dir, "photo");
      await writeFile(src, bytes);
      return turnFromOsd(await run("tesseract", [src, "stdout", "--psm", "0", "--dpi", "150"]));
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }).catch(() => null);
}

/** Première page d'un PDF en photo (JPEG), à la taille où les scans sont lus. */
export async function firstPagePhoto(bytes: Uint8Array): Promise<Uint8Array> {
  return oneAtATime(async () => {
    const dir = await mkdtemp(join(dossierTravail(), "altair-ocr-"));
    try {
      const src = join(dir, "doc.pdf");
      await writeFile(src, bytes);
      await run("pdftoppm", [
        "-scale-to",
        "2400",
        "-jpeg",
        "-f",
        "1",
        "-l",
        "1",
        "-singlefile",
        src,
        join(dir, "page"),
      ]);
      return new Uint8Array(await readFile(join(dir, "page.jpg")));
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
}

/** La photo tournée de `deg` degrés dans le sens des aiguilles, en JPEG. */
export async function turnedPhoto(bytes: Uint8Array, deg: 90 | 180 | 270): Promise<Uint8Array> {
  const image = await loadImageSafe(bytes);
  const { createCanvas } = await import("@napi-rs/canvas");
  const lying = deg !== 180;
  const c = createCanvas(lying ? image.height : image.width, lying ? image.width : image.height);
  const g = c.getContext("2d");
  g.translate(c.width / 2, c.height / 2);
  g.rotate((deg * Math.PI) / 180);
  g.drawImage(image, -image.width / 2, -image.height / 2);
  return new Uint8Array(await c.encode("jpeg", 85));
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
