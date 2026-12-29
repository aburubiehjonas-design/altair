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
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { currentTenant } from "@/lib/db/tenant";
import { DomainError } from "@/lib/errors";
import { dossierTravail } from "@/lib/files/dossier-partage";
import {
  JOB_MAX_MINUTES,
  MAX_WAITING_ALL,
  MAX_WAITING_JOBS,
  TOOL_MAX_CPU_SECONDS,
  TOOL_MAX_MEMORY_BYTES,
  TOOL_TIMEOUT_MS,
  WORK_MAX_BYTES,
} from "./limits";

export type PdfErrorReason = "mot_de_passe" | "restriction" | "illisible";

export class PdfEngineError extends DomainError {
  /** Pourquoi le traitement est refusé : la page propose alors le bon champ (mot de passe) ou le bon outil. */
  readonly reason: PdfErrorReason | null;
  constructor(message: string, opts?: { reason?: PdfErrorReason }) {
    super(message);
    this.reason = opts?.reason ?? null;
  }
}

/** Le moteur a échoué : la personne lit une phrase claire, le nom du programme et son code restent dans le journal. */
export function engineFailed(tool: string, code: number, message: string): PdfEngineError {
  console.error(`[altair-pdf] ${tool} : code ${code}`);
  return new PdfEngineError(message);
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
export const tooLong = (minutes: number) =>
  `Traitement arrêté après ${minutes} minutes : divisez le document en plusieurs parties.`;
const TOO_BIG = "Ce document déplie trop de données pour être traité en une fois : divisez-le en plusieurs parties.";
/** Pourquoi le traitement s'arrête : « Annuler », ou sa durée maximale atteinte. */
const stopReason = (signal: AbortSignal) =>
  signal.reason instanceof PdfEngineError ? signal.reason : new PdfEngineError(CANCELLED);
/** À appeler avant de garder un résultat : un outil arrêté en route a pu laisser un document incomplet. */
export const stopIfCancelled = () => {
  const signal = jobContext.getStore()?.signal;
  if (signal?.aborted) throw stopReason(signal);
};

interface Waiting {
  company: string;
  start: () => void;
  /** Rang dans la file, dit à l'utilisateur à chaque fois qu'il avance. */
  tell: (before: number) => void;
}
/** `served` : rang du dernier passage de chaque entreprise, oublié quand la file se vide. */
type Lane = { busy: boolean; waiting: Waiting[]; served: Map<string, number> };
const newLane = (): Lane => ({ busy: false, waiting: [], served: new Map() });
/**
 * Trois files : les traitements longs (lecture OCR, conversions), les traitements de quelques secondes (tourner,
 * fusionner…), qui n'attendent pas derrière le scan d'un collègue, et les gestes courts (aperçu, lecture des pages).
 */
const lanes: Record<"lourd" | "rapide" | "court", Lane> = {
  lourd: newLane(),
  rapide: newLane(),
  court: newLane(),
};
const serve = (served: Map<string, number>, company: string) =>
  served.set(company, Math.max(0, ...served.values()) + 1);
/** Ordre de passage : l'entreprise servie il y a le plus longtemps d'abord, puis l'ordre d'arrivée. */
function upcoming({ waiting, served }: Lane): Waiting[] {
  const [left, turns, out] = [[...waiting], new Map(served), [] as Waiting[]];
  const rank = (w: Waiting) => turns.get(w.company) ?? 0;
  while (left.length) {
    const next = left.reduce((a, b) => (rank(b) < rank(a) ? b : a));
    left.splice(left.indexOf(next), 1);
    serve(turns, next.company);
    out.push(next);
  }
  return out;
}
const tellAll = (lane: Lane) => upcoming(lane).forEach((w, i) => w.tell(i + 1));

/** Attend son tour ; « Annuler » rend la place aussitôt. */
function turn(lane: Lane, company: string): Promise<void> {
  const { signal, onStep } = jobContext.getStore() ?? {};
  return new Promise((resolve, reject) => {
    const leave = () => {
      lane.waiting = lane.waiting.filter((w) => w !== me);
      tellAll(lane);
      reject(new PdfEngineError(CANCELLED));
    };
    const me: Waiting = {
      company,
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

/**
 * File d'attente : un traitement à la fois par file, d'une durée limitée, chaque entreprise à son tour. Une seule ne peut ni
 * remplir la file ni la garder pour elle (C13-160).
 */
export async function oneJobAtATime<T>(
  job: () => Promise<T>,
  kind: keyof typeof lanes = "lourd",
  minutes: number = JOB_MAX_MINUTES[kind],
): Promise<T> {
  const lane = lanes[kind];
  const asked = jobContext.getStore();
  const company = currentTenant() ?? "";
  stopIfCancelled();
  if (lane.busy) {
    if (
      lane.waiting.length >= MAX_WAITING_ALL ||
      lane.waiting.filter((w) => w.company === company).length >= MAX_WAITING_JOBS
    )
      throw new PdfEngineError("Beaucoup de documents sont en cours de traitement : réessayez dans une minute.");
    await turn(lane, company);
    reportStep("Traitement en cours");
  }
  lane.busy = true;
  serve(lane.served, company);
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(new PdfEngineError(tooLong(minutes))), minutes * 60_000);
  const signal = asked?.signal ? AbortSignal.any([asked.signal, late.signal]) : late.signal;
  try {
    stopIfCancelled();
    return await jobContext.run({ ...asked, signal }, job);
  } finally {
    clearTimeout(timer);
    const [next] = upcoming(lane);
    if (next) {
      lane.waiting = lane.waiting.filter((w) => w !== next);
      serve(lane.served, next.company);
      tellAll(lane);
      next.start();
    } else {
      lane.busy = false;
      lane.served.clear();
    }
  }
}

const PRLIMIT = ["/usr/bin/prlimit", "/bin/prlimit"].find((p) => existsSync(p)) ?? null;

export interface RunResult {
  stdout: Buffer;
  stderr: string;
  code: number;
}

/** Octets écrits dans un dossier de travail, sous-dossiers compris (LibreOffice en crée). */
async function folderBytes(dir: string): Promise<number> {
  let sum = 0;
  for (const f of await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []))
    if (f.isFile())
      sum += await stat(join(f.parentPath, f.name)).then(
        (s) => s.size,
        () => 0,
      );
  return sum;
}
const DISK_CHECK_MS = 500;
/** Appelle `full` dès que le dossier dépasse `most` octets ; rend de quoi arrêter la surveillance. */
function watchDisk(dir: string, most: number, full: () => void): () => void {
  let timer: NodeJS.Timeout | undefined;
  let done = false;
  const look = async () => {
    if ((await folderBytes(dir)) > most) full();
    else if (!done) timer = setTimeout(() => void look(), DISK_CHECK_MS);
  };
  timer = setTimeout(() => void look(), DISK_CHECK_MS);
  return () => {
    done = true;
    clearTimeout(timer);
  };
}

/**
 * Lance un moteur dans le dossier de travail `cwd`. Ne rejette jamais pour un code de sortie non nul : l'appelant juge
 * (qpdf rend 3 pour « réparé avec avertissements »). Rejette si le moteur est absent, dépasse ses limites ou est tué.
 */
export function runEngine(
  engine: Engine,
  args: string[],
  opts: { cwd: string; timeoutMs?: number; input?: Buffer; maxOutputBytes?: number; maxDiskBytes?: number },
): Promise<RunResult> {
  const signal = jobContext.getStore()?.signal;
  if (signal?.aborted) return Promise.reject(stopReason(signal));
  const cmd = PRLIMIT ?? engine;
  const room = opts.maxDiskBytes ?? WORK_MAX_BYTES;
  const finalArgs = PRLIMIT
    ? [
        `--as=${TOOL_MAX_MEMORY_BYTES}`,
        `--cpu=${TOOL_MAX_CPU_SECONDS}`,
        `--nofile=256`,
        `--fsize=${room}`,
        "--",
        engine,
        ...args,
      ]
    : args;
  const maxOutput = opts.maxOutputBytes ?? 64 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, finalArgs, {
      cwd: opts.cwd,
      // Groupe de processus à part : au délai dépassé, tout le groupe est tué (LibreOffice lance un second processus
      // qui survivrait à l'arrêt du premier). `spawn` et non `execFile`, qui ignore cette option : sans groupe, ni le
      // délai, ni « Annuler » n'arrêtaient l'outil (C13-162).
      detached: true,
      env: {
        PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
        HOME: opts.cwd,
        TMPDIR: opts.cwd,
        LANG: "C.UTF-8",
        OMP_THREAD_LIMIT: "1",
        NODE_ENV: process.env.NODE_ENV,
      },
    });
    let stopped: "disque" | "limites" | null = null;
    const killGroup = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        /* groupe déjà terminé */
      }
    };
    const stop = (why: "disque" | "limites") => {
      stopped ??= why;
      killGroup();
    };
    const timer = setTimeout(() => stop("limites"), opts.timeoutMs ?? TOOL_TIMEOUT_MS);
    signal?.addEventListener("abort", killGroup, { once: true });
    const unwatch = watchDisk(opts.cwd, room, () => stop("disque"));
    const settle = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", killGroup);
      unwatch();
      // Un processus resté en arrière-plan dans le groupe (fils de LibreOffice) ne survit jamais au traitement.
      killGroup();
    };
    /** Tout ce que le programme écrit sur un canal, arrêté au-delà de `maxOutput`. */
    const collect = (stream: NodeJS.ReadableStream) => {
      const parts: Buffer[] = [];
      let size = 0;
      stream.on("data", (part: Buffer) => {
        size += part.length;
        if (size > maxOutput) stop("limites");
        else parts.push(part);
      });
      return parts;
    };
    const [out, errors] = [collect(child.stdout), collect(child.stderr)];
    child.on("exit", settle);
    child.on("error", (e: NodeJS.ErrnoException) => {
      settle();
      reject(
        new PdfEngineError(
          e.code === "ENOENT"
            ? `${ENGINE_NAME[engine]} n'est pas installé sur ce serveur.`
            : `${ENGINE_NAME[engine]} a échoué.`,
        ),
      );
    });
    child.on("close", (code, killedBy) => {
      if (signal?.aborted && (code !== 0 || killedBy)) return reject(stopReason(signal));
      if (stopped === "disque") return reject(new PdfEngineError(TOO_BIG));
      if (stopped || killedBy || code === null)
        return reject(
          new PdfEngineError(
            `${ENGINE_NAME[engine]} a dépassé ses limites (durée, mémoire ou processeur) : document trop lourd pour être traité en une fois.`,
          ),
        );
      resolve({ stdout: Buffer.concat(out), stderr: Buffer.concat(errors).toString("utf8"), code });
    });
    // Le programme peut finir sans lire toute son entrée.
    child.stdin.on("error", () => {});
    child.stdin.end(opts.input);
  });
}

const workRoot = () => dossierTravail(process.env.ALTAIR_PDF_WORK_DIR);

/**
 * Dossiers laissés par un serveur arrêté net pendant un traitement ou la lecture d'un bon (`ocr/tesseract.ts`) : effacés une
 * heure après leur dernière écriture.
 */
export async function sweepWorkDirs(now = Date.now()): Promise<void> {
  for (const racine of new Set([workRoot(), dossierTravail()]))
    for (const n of await readdir(racine).catch(() => [] as string[])) {
      if (!/^altair-(?:pdf|ocr)-[A-Za-z0-9]{6}$/.test(n)) continue;
      const s = await stat(join(racine, n)).catch(() => null);
      if (s && now - s.mtimeMs > 60 * 60 * 1000) await rm(join(racine, n), { recursive: true, force: true });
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
