/**
 * ALTAÏR PDF : exécution isolée des moteurs externes (qpdf, Poppler, Ghostscript, Tesseract). Serveur seulement.
 *
 * - Un seul traitement long et un seul court à la fois par copie du serveur (files d'attente), sur un seul cœur (`OMP_THREAD_LIMIT=1`).
 * - Chaque outil tourne avec un plafond de mémoire et de temps processeur (`prlimit`, util-linux) et une durée maximale.
 * - Environnement vidé : seul PATH est transmis, HOME pointe vers le dossier de travail, aucune variable secrète ne passe.
 * - Les mots de passe ne figurent jamais dans la ligne de commande (visible par `ps`) : ils sont écrits dans un fichier
 *   d'arguments (droits 600) du dossier de travail, effacé avec lui à la fin du traitement.
 * - Chaque traitement a son propre dossier temporaire, toujours effacé (même en cas d'erreur).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { execFile, type ExecFileOptionsWithBufferEncoding, type ExecFileException } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DomainError } from "@/lib/errors";
import { MAX_WAITING_JOBS, TOOL_MAX_CPU_SECONDS, TOOL_MAX_MEMORY_BYTES, TOOL_TIMEOUT_MS } from "./limits";

export type PdfErrorReason = "mot_de_passe" | "restriction" | "illisible";

export class PdfEngineError extends DomainError {
  /** Pourquoi le traitement est refusé : la page propose alors le bon champ (mot de passe) ou le bon outil. */
  readonly reason: PdfErrorReason | null;
  constructor(message: string, opts?: { reason?: PdfErrorReason }) {
    super(message);
    this.reason = opts?.reason ?? null;
  }
}

/** Moteurs externes utilisés (paquets Debian de l'image du serveur). */
export type Engine =
  | "qpdf"
  | "pdftoppm"
  | "pdftotext"
  | "pdfinfo"
  | "pdffonts"
  | "pdfimages"
  | "pdftohtml"
  | "gs"
  | "tesseract"
  | "soffice"
  | "heif-convert"
  | "fc-match";

const ENGINE_NAME: Record<Engine, string> = {
  qpdf: "qpdf",
  pdftoppm: "Poppler",
  pdftotext: "Poppler",
  pdfinfo: "Poppler",
  pdffonts: "Poppler",
  pdfimages: "Poppler",
  pdftohtml: "Poppler",
  gs: "Ghostscript",
  tesseract: "Tesseract",
  soffice: "LibreOffice",
  "heif-convert": "libheif",
  "fc-match": "fontconfig",
};

/** Traitement en cours : arrêt demandé par l'utilisateur et étape affichée (« Lecture de la page 3 sur 12 »). */
interface JobContext {
  signal?: AbortSignal;
  onStep?: (step: string) => void;
}
const jobContext = new AsyncLocalStorage<JobContext>();
export const withJobContext = <T>(ctx: JobContext, fn: () => Promise<T>): Promise<T> => jobContext.run(ctx, fn);
/** Étape réelle du traitement en cours, montrée à l'utilisateur ; sans effet hors d'un traitement suivi. */
export const reportStep = (step: string) => jobContext.getStore()?.onStep?.(step);

export const CANCELLED = "Traitement annulé.";
const stopIfCancelled = () => {
  if (jobContext.getStore()?.signal?.aborted) throw new PdfEngineError(CANCELLED);
};

interface Waiting {
  start: () => void;
  /** Rang dans la file, dit à l'utilisateur à chaque fois qu'il avance. */
  tell: (before: number) => void;
}
type Lane = { busy: boolean; waiting: Waiting[] };
/**
 * Trois files : les traitements longs (lecture OCR, conversions), les traitements de quelques secondes (tourner,
 * fusionner…), qui n'attendent pas derrière le scan d'un collègue, et les gestes courts (aperçu, lecture des pages).
 */
const lanes: Record<"lourd" | "rapide" | "court", Lane> = {
  lourd: { busy: false, waiting: [] },
  rapide: { busy: false, waiting: [] },
  court: { busy: false, waiting: [] },
};
const tellAll = (lane: Lane) => lane.waiting.forEach((w, i) => w.tell(i + 1));

/** Attend son tour ; « Annuler » rend la place aussitôt. */
function turn(lane: Lane): Promise<void> {
  const { signal, onStep } = jobContext.getStore() ?? {};
  return new Promise((resolve, reject) => {
    const leave = () => {
      lane.waiting = lane.waiting.filter((w) => w !== me);
      tellAll(lane);
      reject(new PdfEngineError(CANCELLED));
    };
    const me: Waiting = {
      start: () => {
        signal?.removeEventListener("abort", leave);
        resolve();
      },
      tell: (before) =>
        onStep?.(
          before === 1
            ? "En attente : un traitement avant le vôtre"
            : `En attente : ${before} traitements avant le vôtre`,
        ),
    };
    signal?.addEventListener("abort", leave, { once: true });
    lane.waiting.push(me);
    tellAll(lane);
  });
}

/** File d'attente : un traitement à la fois par file, MAX_WAITING_JOBS en attente au plus. */
export async function oneJobAtATime<T>(job: () => Promise<T>, kind: keyof typeof lanes = "lourd"): Promise<T> {
  const lane = lanes[kind];
  stopIfCancelled();
  if (lane.busy) {
    if (lane.waiting.length >= MAX_WAITING_JOBS)
      throw new PdfEngineError("Beaucoup de documents sont en cours de traitement : réessayez dans une minute.");
    await turn(lane);
    reportStep("Traitement en cours");
  }
  lane.busy = true;
  try {
    stopIfCancelled();
    return await job();
  } finally {
    const next = lane.waiting.shift();
    if (next) {
      tellAll(lane);
      next.start();
    } else lane.busy = false;
  }
}

const PRLIMIT = ["/usr/bin/prlimit", "/bin/prlimit"].find((p) => existsSync(p)) ?? null;

export interface RunResult {
  stdout: Buffer;
  stderr: string;
  code: number;
}

/**
 * Lance un moteur dans le dossier de travail `cwd`. Ne rejette jamais pour un code de sortie non nul : l'appelant juge
 * (qpdf rend 3 pour « réparé avec avertissements »). Rejette si le moteur est absent, dépasse ses limites ou est tué.
 */
export function runEngine(
  engine: Engine,
  args: string[],
  opts: { cwd: string; timeoutMs?: number; input?: Buffer; maxOutputBytes?: number },
): Promise<RunResult> {
  const signal = jobContext.getStore()?.signal;
  if (signal?.aborted) return Promise.reject(new PdfEngineError(CANCELLED));
  const cmd = PRLIMIT ?? engine;
  const finalArgs = PRLIMIT
    ? [`--as=${TOOL_MAX_MEMORY_BYTES}`, `--cpu=${TOOL_MAX_CPU_SECONDS}`, `--nofile=256`, "--", engine, ...args]
    : args;
  // `detached` passe tel quel à spawn (absent du type d'execFile).
  const options: ExecFileOptionsWithBufferEncoding & { detached: boolean } = {
    cwd: opts.cwd,
    // Groupe de processus à part : au délai dépassé, tout le groupe est tué (LibreOffice lance un second processus
    // qui survivrait à l'arrêt du premier).
    detached: true,
    maxBuffer: opts.maxOutputBytes ?? 64 * 1024 * 1024,
    encoding: "buffer",
    killSignal: "SIGKILL",
    env: {
      PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
      HOME: opts.cwd,
      TMPDIR: opts.cwd,
      LANG: "C.UTF-8",
      OMP_THREAD_LIMIT: "1",
      NODE_ENV: process.env.NODE_ENV,
    },
  };
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, finalArgs, options, (err: ExecFileException | null, stdout: Buffer, stderr: Buffer) => {
      const errText = Buffer.isBuffer(stderr) ? stderr.toString("utf8") : String(stderr ?? "");
      if (err) {
        if (signal?.aborted) return reject(new PdfEngineError(CANCELLED));
        const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: unknown; signal?: string | null };
        if (e.code === "ENOENT")
          return reject(new PdfEngineError(`${ENGINE_NAME[engine]} n'est pas installé sur ce serveur.`));
        if (e.killed || e.signal)
          return reject(
            new PdfEngineError(
              `${ENGINE_NAME[engine]} a dépassé ses limites (durée, mémoire ou processeur) : document trop lourd pour être traité en une fois.`,
            ),
          );
        if (typeof e.code === "number") return resolve({ stdout: stdout as Buffer, stderr: errText, code: e.code });
        return reject(new PdfEngineError(`${ENGINE_NAME[engine]} a échoué.`));
      }
      resolve({ stdout: stdout as Buffer, stderr: errText, code: 0 });
    });
    const killGroup = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        /* groupe déjà terminé */
      }
    };
    const timer = setTimeout(killGroup, opts.timeoutMs ?? TOOL_TIMEOUT_MS);
    signal?.addEventListener("abort", killGroup, { once: true });
    child.on("exit", () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", killGroup);
      // Un processus resté en arrière-plan dans le groupe (fils de LibreOffice) ne survit jamais au traitement.
      killGroup();
    });
    if (opts.input) child.stdin?.end(opts.input);
    else child.stdin?.end();
  });
}

const workRoot = () => process.env.ALTAIR_PDF_WORK_DIR || tmpdir();

/** Dossiers laissés par un serveur arrêté net pendant un traitement : effacés une heure après leur dernière écriture. */
export async function sweepWorkDirs(now = Date.now()): Promise<void> {
  for (const n of await readdir(workRoot()).catch(() => [] as string[])) {
    if (!/^altair-pdf-[A-Za-z0-9]{6}$/.test(n)) continue;
    const s = await stat(join(workRoot(), n)).catch(() => null);
    if (s && now - s.mtimeMs > 60 * 60 * 1000) await rm(join(workRoot(), n), { recursive: true, force: true });
  }
}

/** Dossier de travail d'un traitement, toujours effacé à la fin (réussite ou erreur). */
export async function withWorkDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(workRoot(), "altair-pdf-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Fichier d'arguments qpdf (`@fichier`) : un argument par ligne, droits 600. Sert à passer les mots de passe sans
 * qu'ils apparaissent dans la liste des processus. Le fichier vit dans le dossier de travail, effacé à la fin.
 */
export async function qpdfArgFile(dir: string, args: string[]): Promise<string> {
  if (args.some((a) => a.includes("\n") || a.includes("\r")))
    throw new PdfEngineError("Mot de passe invalide : retours à la ligne interdits.");
  const path = join(dir, `args-${randomBytes(8).toString("hex")}.txt`);
  await writeFile(path, args.join("\n") + "\n", { mode: 0o600 });
  return `@${path}`;
}

/**
 * Travail qpdf décrit en JSON (`--job-json-file`), droits 600. Pour chiffrer : dans un fichier d'arguments, un mot de
 * passe qui commence par « - » est pris pour une option, et qpdf le recopie dans son message d'erreur.
 */
export async function qpdfJobFile(dir: string, job: Record<string, unknown>): Promise<string> {
  const path = join(dir, `travail-${randomBytes(8).toString("hex")}.json`);
  await writeFile(path, JSON.stringify(job), { mode: 0o600 });
  return `--job-json-file=${path}`;
}
