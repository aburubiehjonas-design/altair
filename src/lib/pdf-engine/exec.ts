/**
 * ALTAÏR PDF : exécution isolée des moteurs externes (qpdf, Poppler, Ghostscript, Tesseract). Serveur seulement.
 *
 * - Un seul traitement lourd à la fois par copie du serveur (file d'attente), sur un seul cœur (`OMP_THREAD_LIMIT=1`).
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
import { mkdtemp, rm, writeFile } from "node:fs/promises";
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

type Lane = { busy: boolean; waiting: (() => void)[] };
/** Deux files : les traitements, et les gestes courts (aperçu, lecture des pages) qui n'attendent pas un OCR. */
const lanes: Record<"lourd" | "court", Lane> = {
  lourd: { busy: false, waiting: [] },
  court: { busy: false, waiting: [] },
};

/** File d'attente : un traitement à la fois par file, MAX_WAITING_JOBS en attente au plus. */
export async function oneJobAtATime<T>(job: () => Promise<T>, kind: keyof typeof lanes = "lourd"): Promise<T> {
  const lane = lanes[kind];
  if (lane.busy) {
    if (lane.waiting.length >= MAX_WAITING_JOBS)
      throw new PdfEngineError("Beaucoup de documents sont en cours de traitement : réessayez dans une minute.");
    reportStep("En attente d'un autre traitement");
    await new Promise<void>((resolve) => lane.waiting.push(resolve));
  }
  lane.busy = true;
  try {
    stopIfCancelled();
    return await job();
  } finally {
    const next = lane.waiting.shift();
    if (next) next();
    else lane.busy = false;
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

/** Dossier de travail d'un traitement, toujours effacé à la fin (réussite ou erreur). */
export async function withWorkDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(process.env.ALTAIR_PDF_WORK_DIR || tmpdir(), "altair-pdf-"));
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
 * Réglages de chiffrement qpdf dans un fichier JSON (droits 600), comme `qpdfArgFile` pour rester hors de la liste des
 * processus. En arguments simples, un mot de passe qui commence par « - » était pris pour une option et le document refusé.
 */
export async function qpdfEncryptFile(
  dir: string,
  e: { user: string; owner: string; print: string; extract: string; modify: string },
): Promise<string> {
  const path = join(dir, `chiffrement-${randomBytes(8).toString("hex")}.json`);
  const encrypt = {
    userPassword: e.user,
    ownerPassword: e.owner,
    "256bit": { print: e.print, extract: e.extract, modify: e.modify },
  };
  await writeFile(path, JSON.stringify({ encrypt }), { mode: 0o600 });
  return `--job-json-file=${path}`;
}
