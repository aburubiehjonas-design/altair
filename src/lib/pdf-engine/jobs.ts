/**
 * AltairPDF : traitements longs suivis en direct (audit 360°, chantier 20). Serveur seulement.
 *
 * Avant : la page attendait la fin du traitement dans une seule requête, coupée au bout de 60 secondes par le serveur web
 * (lecture OCR d'un vrai dossier de 20 pages, par exemple) ; l'utilisateur voyait une erreur alors que le travail
 * continuait. Désormais la requête rend la main après quelques secondes et la page demande où en est le travail.
 *
 * L'état vit dans le dossier temporaire (deux copies du serveur web se partagent les visites : la mémoire d'une seule ne
 * suffit pas), au nom de l'organisation et de l'utilisateur, 30 minutes au plus. Aucun mot de passe n'y est écrit. Un
 * battement toutes les secondes distingue un travail long d'un travail perdu (serveur redémarré pendant une mise en ligne).
 */
import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dossierPartage } from "@/lib/files/dossier-partage";
import { withJobContext } from "./exec";
import { RESULT_TTL_MS } from "./limits";

type Owner = { organizationId: string; userId: string };
interface JobFile<T> extends Owner {
  step: string;
  startedAt: number;
  beatAt: number;
  done: boolean;
  value?: T;
}
export type JobView<T> =
  { state: "cours"; step: string; seconds: number } | { state: "fini"; value: T } | { state: "perdu" };

const ID_RE = /^[A-Za-z0-9_-]{32}$/;
const BEAT_MS = 1000;
/** Sans battement depuis ce délai, le travail est perdu (copie du serveur arrêtée). */
export const LOST_AFTER_MS = 30_000;
const root = () => join(dossierPartage(process.env.ALTAIR_PDF_RESULTS_DIR), "altair-pdf-travaux");
const file = (id: string) => join(root(), `${id}.json`);
const stopFile = (id: string) => join(root(), `${id}.stop`);

/** Écriture d'un bloc : une page qui lit au même instant ne voit jamais un état à moitié écrit. */
async function save<T>(id: string, job: JobFile<T>) {
  const tmp = join(root(), `${id}.${randomBytes(4).toString("hex")}.tmp`);
  await writeFile(tmp, JSON.stringify(job), { mode: 0o600 });
  await rename(tmp, file(id));
}

async function load<T>(owner: Owner, id: string): Promise<JobFile<T> | null> {
  if (!ID_RE.test(id)) return null;
  try {
    const j = JSON.parse(await readFile(file(id), "utf8")) as JobFile<T>;
    return j.organizationId === owner.organizationId && j.userId === owner.userId ? j : null;
  } catch {
    return null;
  }
}

/**
 * Lance un travail et l'attend `waitMs` au plus. Court : sa valeur revient tout de suite. Long : son numéro revient, le
 * travail continue. `work` ne doit jamais rejeter (l'appelant transforme l'erreur en message lisible).
 */
export async function runJob<T>(
  owner: Owner,
  work: () => Promise<T>,
  waitMs = 8000,
): Promise<{ value: T } | { jobId: string }> {
  await mkdir(root(), { recursive: true, mode: 0o700 });
  const id = randomBytes(24).toString("base64url");
  const now = Date.now();
  const job: JobFile<T> = { ...owner, step: "Traitement en cours", startedAt: now, beatAt: now, done: false };
  await save(id, job);
  const stop = new AbortController();
  let writing = Promise.resolve();
  const beat = setInterval(() => {
    writing = writing
      .then(async () => {
        if (await stat(stopFile(id)).catch(() => null)) stop.abort();
        if (job.done) return;
        job.beatAt = Date.now();
        await save(id, job);
      })
      .catch(() => undefined);
  }, BEAT_MS);
  let answered = false;
  let ended = false;
  const finished = withJobContext({ signal: stop.signal, onStep: (s) => (job.step = s) }, work).then(async (value) => {
    clearInterval(beat);
    await writing;
    await rm(stopFile(id), { force: true });
    // Décidé d'un bloc : si le délai tombait pendant l'effacement ci-dessous, la page recevait le numéro d'un travail effacé (C12-350).
    ended = true;
    if (answered) await save(id, { ...job, done: true, value }).catch(() => undefined);
    else await rm(file(id), { force: true });
    return value;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const first = await Promise.race([
    finished.then((value) => ({ value })),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        if (ended) return;
        answered = true;
        resolve(null);
      }, waitMs);
    }),
  ]).finally(() => clearTimeout(timer));
  return first ?? { jobId: id };
}

/** Où en est ce travail ? Pour son propriétaire seulement ; un travail inconnu ou sans battement est « perdu ». */
export async function readJob<T>(owner: Owner, id: string, now = Date.now()): Promise<JobView<T>> {
  const j = await load<T>(owner, id);
  if (!j) return { state: "perdu" };
  if (j.done) return { state: "fini", value: j.value as T };
  if (now - j.beatAt > LOST_AFTER_MS) return { state: "perdu" };
  return { state: "cours", step: j.step, seconds: Math.round((now - j.startedAt) / 1000) };
}

/** « Annuler » : la copie du serveur qui travaille voit la demande au battement suivant et arrête l'outil en cours. */
export async function cancelJob(owner: Owner, id: string): Promise<boolean> {
  const j = await load(owner, id);
  if (!j || j.done) return false;
  await writeFile(stopFile(id), "", { mode: 0o600 });
  return true;
}

/** Efface les états de plus de 30 minutes sans battement (appelé par `janitor.ts`). */
export async function sweepJobs(now = Date.now()): Promise<void> {
  for (const n of await readdir(root()).catch(() => [] as string[])) {
    const s = await stat(join(root(), n)).catch(() => null);
    if (s && now - s.mtimeMs > RESULT_TTL_MS) await rm(join(root(), n), { force: true });
  }
}

/** « Effacer maintenant » : états terminés effacés, travaux en cours arrêtés. */
export async function deleteOwnerJobs(owner: Owner): Promise<void> {
  for (const n of await readdir(root()).catch(() => [] as string[])) {
    const id = n.replace(/\.json$/, "");
    const j = n === id ? null : await load(owner, id);
    if (j?.done) await rm(file(id), { force: true });
    else if (j) await cancelJob(owner, id);
  }
}
