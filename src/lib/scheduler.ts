import { CHANGES_EVERY_MS, runPennylaneChanges } from "@/lib/services/finance/pennylane-changes";
import { runGoogleReviews } from "@/lib/services/marketing/google-business";
import { noteSchedulerTick, pingHeartbeat } from "@/lib/services/platform/supervision";
import { noteSchedulerPass, recordIncidents } from "@/lib/services/platform/platform-incidents";
import { passFailure, safeTaskError } from "@/lib/platform/incidents";
import { pool } from "@/lib/db/pool";
import { siLibre } from "@/lib/db/verrou";
import { runXhsReminders } from "@/lib/services/marketing/xiaohongshu-auto";
import { moduleOfferedAnywhere } from "@/lib/modules/packs";
import { runPlanningNotices } from "@/lib/services/team/planning-notices";
import { info, type SchedulerStep } from "@/lib/scheduler-commun";
import { etapesTerrain } from "@/lib/scheduler-etapes-terrain";
import { etapesVeille } from "@/lib/scheduler-etapes-veille";
import { etapesRappels } from "@/lib/scheduler-etapes-rappels";
import { etapesEchanges } from "@/lib/scheduler-etapes-echanges";
import { etapesEnvois } from "@/lib/scheduler-etapes-envois";
const WD: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
/** Jour de la semaine à Paris (ISO : 1 = lundi … 7 = dimanche). */
export const parisIsoWeekday = (now = new Date()) =>
  WD[new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", weekday: "short" }).format(now)] ?? 1;

const g = globalThis as { __altairScheduler?: NodeJS.Timeout };
let running = false;
let pausedLogged = false;

/**
 * Étapes à exécuter : celles des modules masqués pour tout le monde (réservations, challenges, boîtes mail, réseaux sociaux,
 * rapports, données publiques de Finance) sont retirées. Rien n'est supprimé : réactiver le côté (`SIDES` dans
 * `src/lib/modules/packs.ts`) les relance à la passe suivante.
 */
export function activeSchedulerSteps(
  steps: SchedulerStep[],
  offered: (slug: string) => boolean = moduleOfferedAnywhere,
): { run: SchedulerStep[]; paused: string[] } {
  const run: SchedulerStep[] = [],
    paused: string[] = [];
  for (const s of steps) {
    if (s.module && !offered(s.module)) paused.push(s.name);
    else run.push(s);
  }
  return { run, paused };
}

/** Au-delà, la passe n'attend plus l'étape et fait les suivantes (C12-080). */
export const STEP_LIMIT_MS = 10 * 60_000;
type Fin = { error?: string; done?: boolean };
/** Étapes que la passe a cessé d'attendre : `fin` est posé quand elles se terminent, et lu à la passe suivante. */
const detachees = new Map<string, { depuis: number; fin?: Fin & { le: number } }>();
/** L'autre copie du serveur a pu faire les passes d'après : plus vieille, l'erreur parlerait d'un incident réglé (C12-103). */
const FIN_VALABLE_MS = 60 * 60_000;

type Exclusif = (
  name: string,
  run: () => Promise<unknown>,
) => Promise<{ pris: true; valeur: unknown } | { pris: false }>;
type StepFailure = { name: string; error: string; quotidienne?: boolean };

const messageErreur = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/**
 * Exécute les étapes dans l'ordre, chacune isolée (TEC-002) : une étape qui lève est journalisée avec son nom et sa durée,
 * les suivantes s'exécutent quand même (la file d'e-mails, les rapports et les sorties de salariés ne dépendent plus de l'HACCP).
 *
 * C12-080 : une étape qui ne finit pas (service extérieur en panne, relu restaurant par restaurant) retenait toutes les
 * suivantes, e-mails et alertes compris, pour tout le monde. Au bout de `limiteMs`, elle continue seule et la passe avance.
 * Elle n'est jamais lancée en double : tant qu'elle tourne, les passes suivantes la sautent et la comptent en échec, ici comme
 * dans l'autre copie du serveur (`exclusif`). Son résultat est repris à la passe qui suit sa fin.
 */
export async function runSchedulerSteps(
  steps: SchedulerStep[],
  log: Pick<Console, "error" | "warn"> = console,
  {
    limiteMs = STEP_LIMIT_MS,
    exclusif = async (_name, run) => ({ pris: true, valeur: await run() }),
  }: { limiteMs?: number; exclusif?: Exclusif } = {},
): Promise<{ failed: StepFailure[]; slow: string[]; dailyDone: string[] }> {
  const failed: StepFailure[] = [];
  const dailyDone: string[] = [];
  const slow: string[] = [];
  for (const step of steps) {
    // Un seul échec par étape : celui d'une étape détachée et celui de sa reprise ouvriraient deux fois le même incident.
    const echec = (error: string) => {
      if (!failed.some((f) => f.name === step.name))
        failed.push({ name: step.name, error, ...(step.quotidienne ? { quotidienne: true } : {}) });
    };
    const faite = () => {
      if (step.quotidienne && !failed.some((f) => f.name === step.name)) dailyDone.push(step.name);
    };
    const avant = detachees.get(step.name);
    if (avant && !avant.fin) {
      echec(`toujours en cours depuis ${Math.round((Date.now() - avant.depuis) / 60_000)} min`);
      continue;
    }
    if (avant?.fin) {
      detachees.delete(step.name);
      const { error, done, le } = avant.fin;
      if (error && Date.now() - le <= FIN_VALABLE_MS) echec(error);
      else if (done) faite();
    }

    const t0 = Date.now();
    const travail = exclusif(step.name, step.run).then(
      (r) => (r.pris ? { done: r.valeur === true } : { error: "toujours en cours dans l'autre copie du serveur" }),
      (e: unknown) => {
        log.error(`[planificateur] étape « ${step.name} » en échec (${Date.now() - t0} ms)`, e);
        return { error: messageErreur(e) };
      },
    );
    let minuteur: NodeJS.Timeout | undefined;
    const fin: Fin | null = await Promise.race([
      travail,
      new Promise<null>((ok) => (minuteur = setTimeout(() => ok(null), limiteMs))),
    ]);
    clearTimeout(minuteur);
    if (!fin) {
      const suivi: { depuis: number; fin?: Fin & { le: number } } = { depuis: t0 };
      detachees.set(step.name, suivi);
      void travail.then((f) => (suivi.fin = { ...f, le: Date.now() }));
      slow.push(step.name);
      log.warn(`[planificateur] étape « ${step.name} » trop longue : la passe continue sans l'attendre`);
      continue;
    }
    if (fin.error !== undefined) echec(fin.error);
    else if (fin.done) faite();
    const ms = Date.now() - t0;
    if (ms > 60_000) {
      slow.push(step.name);
      log.warn(`[planificateur] étape « ${step.name} » lente : ${Math.round(ms / 1000)} s`);
    }
  }
  return { failed, slow, dailyDone };
}

/** Clé du verrou PostgreSQL du planificateur (TEC-010) : une seule passe à la fois, même avec plusieurs processus. */
export const SCHEDULER_LOCK_KEY = 74_102_026;

/**
 * Verrou de session sur une connexion dédiée : null si un autre processus tient déjà la passe.
 * La connexion est gardée pendant la passe (le verrou vit avec elle) puis rendue par `release`.
 */
export async function acquireSchedulerLock(
  p: Pick<typeof pool, "connect"> = pool,
  key: number = SCHEDULER_LOCK_KEY,
): Promise<{ release: () => Promise<void> } | null> {
  const client = await p.connect();
  try {
    const r = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [key]);
    if (!r.rows[0]?.ok) {
      client.release();
      return null;
    }
  } catch (e) {
    client.release(e as Error);
    throw e;
  }
  return {
    release: async () => {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [key]);
        client.release();
      } catch (e) {
        client.release(e as Error);
      }
    },
  };
}

/**
 * Les étapes d'une passe, dans l'ordre (les automatisations avant l'envoi de la file pour que leurs e-mails partent dans la
 * même passe). Une étape s'ajoute dans le fichier de son groupe.
 */
export function schedulerSteps(now: Date): SchedulerStep[] {
  return [
    ...etapesTerrain(now),
    ...etapesVeille(now),
    ...etapesRappels(now),
    ...etapesEchanges(now),
    ...etapesEnvois(now),
  ];
}

/**
 * Une passe : chaque étape isolée (TEC-002), une seule passe à la fois sur tous les processus (verrou PostgreSQL, TEC-010).
 * La supervision reçoit la liste des étapes en échec.
 */
export async function tick(now = new Date()) {
  if (running) return;
  running = true;
  const started = Date.now();
  let failure: unknown = null;
  let lock: Awaited<ReturnType<typeof acquireSchedulerLock>> = null;
  let skipped = false;
  try {
    lock = await acquireSchedulerLock();
    if (!lock) {
      skipped = true;
      info("passe déjà en cours dans un autre processus : ignorée");
      return;
    }
    const noter = (at: Date, start: boolean) =>
      noteSchedulerPass(at, start).catch((e) => console.error("[planificateur] heure de la passe", e));
    await noter(now, true);
    const { run, paused } = activeSchedulerSteps(schedulerSteps(now));
    if (paused.length && !pausedLogged) {
      pausedLogged = true;
      info(`suspendues tant que leur module est masqué : ${paused.join(", ")}`);
    }
    const r = await runSchedulerSteps(run, console, {
      exclusif: (name, travail) => siLibre(`planificateur:${name}`, travail),
    });
    // Incidents du site (C14-025) : relevés à la fin de chaque passe, étapes en échec comprises.
    await recordIncidents(r.failed, now, undefined, undefined, r.dailyDone).catch((e) =>
      console.error("[planificateur] relevé des incidents", e),
    );
    await noter(new Date(), false);
    if (r.failed.length) failure = new Error(passFailure(r.failed));
  } catch (e) {
    failure = new Error(safeTaskError(e instanceof Error ? e.message : String(e)));
    console.error("[planificateur]", e);
  } finally {
    running = false;
    if (lock) await lock.release();
    // Supervision (ADR-185) : état de la passe pour la console, et signal de vie extérieur s'il est configuré.
    // Une passe ignorée (autre processus déjà en cours) n'est pas comptée comme réussie : c'est l'autre passe qui signale.
    if (!skipped) {
      noteSchedulerTick(now, Date.now() - started, failure);
      void pingHeartbeat(!!failure);
    }
  }
}

/** Verrou PostgreSQL de la boucle des avis Google (une seule à la fois sur tous les processus). */
export const GOOGLE_REVIEWS_LOCK_KEY = 74_102_027;
let googleRunning = false;
/**
 * Avis Google (v0.132, toutes les minutes depuis la v0.303 : demande du porteur « répondre à la minute près ») : lecture des
 * nouveaux avis puis publication des réponses dues (8 h – 22 h) ; rien sans identifiant Google. Une lecture par fiche et par
 * minute au plus (BASE_SYNC_INTERVAL_MS, sync-budget.ts), soit environ 1 requête par minute et par fiche sur le quota de 300 (K-389) ; depuis la
 * v0.638 au plus 200 lectures par minute pour tout ALTAIR, fiches les moins récemment lues d'abord (sync-budget.ts).
 */
export async function googleReviewsTick(now = new Date()) {
  if (googleRunning) return;
  googleRunning = true;
  let lock: Awaited<ReturnType<typeof acquireSchedulerLock>> = null;
  try {
    lock = await acquireSchedulerLock(pool, GOOGLE_REVIEWS_LOCK_KEY);
    if (!lock) return;
    const gr = await runGoogleReviews(now);
    if (gr.added || gr.published)
      info(`avis Google : ${gr.added} nouvel(s) avis, ${gr.published} réponse(s) publiée(s)`);
  } catch (e) {
    console.error("[planificateur] avis Google", e);
  } finally {
    googleRunning = false;
    if (lock) await lock.release();
  }
}

/** Verrou PostgreSQL de la boucle des changements Pennylane (lot 6 « Pennylane dans ALTAIR », v0.544). */
const PENNYLANE_CHANGES_LOCK_KEY = 74_102_028;
let pennylaneRunning = false;
/** Pennylane en temps réel : changements relus toutes les 5 minutes, Pennylane relu seulement si une pièce a changé. */
async function pennylaneChangesTick(now = new Date()) {
  if (pennylaneRunning) return;
  pennylaneRunning = true;
  let lock: Awaited<ReturnType<typeof acquireSchedulerLock>> = null;
  try {
    lock = await acquireSchedulerLock(pool, PENNYLANE_CHANGES_LOCK_KEY);
    if (!lock) return;
    const r = await runPennylaneChanges(now);
    if (r.synced) info(`Pennylane : ${r.synced} connexion(s) relue(s) après un changement`);
  } catch (e) {
    console.error("[planificateur] changements Pennylane", e);
  } finally {
    pennylaneRunning = false;
    if (lock) await lock.release();
  }
}

/** Verrou PostgreSQL des sonneries Xiaohongshu (v0.791). */
const XHS_LOCK_KEY = 74_102_029;
let xhsRunning = false;
/** Sonneries Xiaohongshu : chaque minute, pour sonner à l'heure choisie (publier, regarder les commentaires). */
async function xhsRemindersTick(now = new Date()) {
  if (xhsRunning || !moduleOfferedAnywhere("xiaohongshu")) return;
  xhsRunning = true;
  let lock: Awaited<ReturnType<typeof acquireSchedulerLock>> = null;
  try {
    lock = await acquireSchedulerLock(pool, XHS_LOCK_KEY);
    if (!lock) return;
    const n = await runXhsReminders(now);
    if (n) info(`xiaohongshu : ${n} rappel(s) envoyé(s)`);
  } catch (e) {
    console.error("[planificateur] rappels Xiaohongshu", e);
  } finally {
    xhsRunning = false;
    if (lock) await lock.release();
  }
}

/** Verrou PostgreSQL des changements de planning du jour (tour 181). */
const PLANNING_TODAY_LOCK_KEY = 74_102_031;
let planningRunning = false;
/** Horaires d'aujourd'hui changés : dits dans les minutes qui suivent, sans attendre la passe du quart d'heure. */
async function planningTodayTick(now = new Date()) {
  if (planningRunning) return;
  planningRunning = true;
  let lock: Awaited<ReturnType<typeof acquireSchedulerLock>> = null;
  try {
    lock = await acquireSchedulerLock(pool, PLANNING_TODAY_LOCK_KEY);
    if (!lock) return;
    const { notified } = await runPlanningNotices(now, undefined, { urgent: true });
    if (notified) info(`planning du jour modifié : ${notified} salarié(s) prévenu(s)`);
  } catch (e) {
    console.error("[planificateur] planning du jour", e);
  } finally {
    planningRunning = false;
    if (lock) await lock.release();
  }
}

/**
 * Démarre le planificateur interne (toutes les 15 minutes, première passe 1 minute après le démarrage) et la boucle des avis
 * Google (toutes les minutes). Un seul par processus.
 */
export function startScheduler() {
  if (g.__altairScheduler) return;
  setTimeout(() => void tick(), 60_000).unref();
  g.__altairScheduler = setInterval(() => void tick(), 15 * 60_000);
  g.__altairScheduler.unref();
  setInterval(() => void googleReviewsTick(), 60_000).unref();
  setInterval(() => void xhsRemindersTick(), 60_000).unref();
  setInterval(() => void planningTodayTick(), 60_000).unref();
  setInterval(() => void pennylaneChangesTick(), CHANGES_EVERY_MS).unref();
  console.info("[planificateur] démarré");
}
