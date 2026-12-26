/**
 * Supervision technique (P0 §22, K-013, ADR-185).
 *
 * Contrôles internes, sans service payant :
 * - base de données joignable et temps de réponse ;
 * - migrations : toutes celles du dépôt appliquées en base (l'incident du 30/11/2026 venait de migrations ignorées) ;
 * - planificateur : dernière passe de moins de 35 minutes (il tourne toutes les 15 minutes) ;
 * - sauvegarde de la nuit et test de restauration, relevés par deploy/backup.sh et deploy/restore-test.sh ;
 * - interrupteurs d'urgence du RUNBOOK restés actifs (e-mails, notifications, cloisonnement, tâches coupés) ;
 * - e-mails en file depuis plus d'une heure ; connecteurs en échec ou suspendus.
 * Le résultat s'affiche dans la console de la plateforme (/plateforme). `/api/health` ne renvoie que « ok / dégradé ».
 *
 * Surveillance EXTÉRIEURE (gratuite, compte à ouvrir par le porteur) : un service de « signal de vie » (Healthchecks.io)
 * reçoit un appel à chaque passe du planificateur (ALTAIR_HEARTBEAT_URL), à chaque sauvegarde (BACKUP_HEARTBEAT_URL) et à
 * chaque test de restauration (RESTORE_HEARTBEAT_URL) ; il prévient par e-mail quand un signal manque. La disponibilité du site
 * est sondée de l'extérieur toutes les 10 minutes par GitHub (.github/workflows/surveillance.yml, contrôle « altair-site »).
 * Les adresses sont déduites d'une seule clé (secret GitHub HEALTHCHECKS_PING_KEY, deploy.sh, TECH-003). Rien n'est appelé sans elle.
 * Taille de la base : alerte au-delà de DB_SIZE_ALERT_GB, seuil où les fichiers sortent de la base (TECH-004, ADR-282).
 */
import { ecouterCopies, etatRelais, plusieursServeurs, prevenirCopies } from "@/lib/cache/relais-serveurs";
import { dossierPartageOk } from "@/lib/files/dossier-partage";
import { pluriel } from "@/lib/format/pluriel";
import { readFileSync } from "node:fs";
import path from "node:path";
import { and, count, eq, gt, isNull, like, lt, notInArray, or, sql } from "drizzle-orm";
import { db as defaultDb, pool, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { MAX_AUTO_FAILURES } from "@/lib/integrations/health";
import { STALE_DAYS, STALE_REASON, SUSPENSION_KIND } from "@/lib/services/core/mail";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import { dbGuardCheck } from "@/lib/services/platform/db-guard";
import { publicSourcesCheck } from "@/lib/services/platform/public-sources";
import { etatAntivirus } from "@/lib/files/antivirus";
import { backupCheck, readBackupReports } from "@/lib/platform/backup-status";
import { emergencySwitches } from "@/lib/platform/emergency-switches";
import { serverResources } from "@/lib/platform/server-resources";
import { CONNECTORS } from "@/lib/integrations/registry";
import { schedulerPlacement } from "@/lib/scheduler-placement";

export type CheckStatus = "ok" | "attention" | "panne" | "inconnu";
export interface Check {
  code: string;
  label: string;
  status: CheckStatus;
  detail: string;
  /** Ce qui ne va pas, nommé : quel restaurant, quoi, depuis quand (C14-011). */
  items?: { label: string; detail: string; organizationId: string }[];
  /** Défauts regroupés dans cette ligne, tels que nommés dans `detail` (voir src/lib/platform/incidents.ts). */
  parts?: string[];
}

/* ── Planificateur : état de la dernière passe (même processus que le site) ── */
type SchedulerState = { lastTickAt: Date | null; lastError: string | null; durationMs: number | null };
const g = globalThis as { __altairSchedulerState?: SchedulerState };
const state = (): SchedulerState =>
  (g.__altairSchedulerState ??= { lastTickAt: null, lastError: null, durationMs: null });

export function noteSchedulerTick(at: Date, durationMs: number, error: unknown) {
  const s = state();
  s.lastTickAt = at;
  s.durationMs = durationMs;
  s.lastError = error ? (error instanceof Error ? error.message : String(error)).slice(0, 300) : null;
  // Plusieurs copies de l'application, sur ce serveur ou sur d'autres : la passe est relayée.
  prevenirCopies({ altairSchedulerTick: { at: at.toISOString(), durationMs, error: s.lastError } });
}

/** Passe faite par une autre copie de l'application. */
export function receiveSchedulerTick(m: unknown): boolean {
  const t = (m as { altairSchedulerTick?: { at?: unknown; durationMs?: unknown; error?: unknown } } | null)
    ?.altairSchedulerTick;
  if (!t || typeof t.at !== "string") return false;
  const at = new Date(t.at);
  if (Number.isNaN(at.getTime())) return false;
  const s = state();
  if (s.lastTickAt && s.lastTickAt >= at) return false;
  s.lastTickAt = at;
  s.durationMs = typeof t.durationMs === "number" ? t.durationMs : null;
  s.lastError = typeof t.error === "string" ? t.error.slice(0, 300) : null;
  return true;
}
ecouterCopies("planificateur", { message: receiveSchedulerTick });

/** Signal de vie vers un service extérieur (Healthchecks.io ou équivalent) : jamais bloquant, jamais d'erreur levée. */
export async function pingHeartbeat(
  failed: boolean,
  env: Record<string, string | undefined> = process.env,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const url = env.ALTAIR_HEARTBEAT_URL?.trim();
  if (!url || !/^https:\/\/[^\s]+$/.test(url)) return false;
  try {
    const r = await fetcher(failed ? `${url.replace(/\/$/, "")}/fail` : url, {
      method: "GET",
      signal: AbortSignal.timeout(10_000),
    });
    return r.ok;
  } catch {
    return false;
  }
}

export const SCHEDULER_LATE_MINUTES = 35;
export const OUTBOX_LATE_MINUTES = 60;

/** Nombre de migrations du dépôt (journal Drizzle embarqué dans l'image). null si illisible. */
export function expectedMigrations(cwd = process.cwd()): number | null {
  try {
    const j = JSON.parse(readFileSync(path.join(cwd, "drizzle/meta/_journal.json"), "utf8")) as { entries: unknown[] };
    return j.entries.length;
  } catch {
    return null;
  }
}

async function appliedMigrations(): Promise<number | null> {
  try {
    const { rows } = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations");
    return rows[0]?.n ?? 0;
  } catch {
    return null;
  }
}

/** Contrôles sans donnée métier (utilisables par /api/health) : base et migrations. */
export async function coreChecks(): Promise<Check[]> {
  const t0 = Date.now();
  let dbOk = true;
  try {
    await pool.query("SELECT 1");
  } catch {
    dbOk = false;
  }
  const ms = Date.now() - t0;
  const checks: Check[] = [
    {
      code: "base",
      label: "Base de données",
      status: !dbOk ? "panne" : ms > 500 ? "attention" : "ok",
      detail: dbOk ? `Répond en ${ms} ms.` : "Injoignable.",
    },
  ];
  const expected = expectedMigrations();
  const applied = dbOk ? await appliedMigrations() : null;
  checks.push(
    expected === null || applied === null
      ? {
          code: "migrations",
          label: "Migrations de la base",
          status: "inconnu",
          detail: "Comparaison impossible (journal ou table illisible).",
        }
      : {
          code: "migrations",
          label: "Migrations de la base",
          status: applied >= expected ? "ok" : "panne",
          detail:
            applied >= expected
              ? `${applied} migrations appliquées.`
              : `${applied} appliquées sur ${expected} : la base n'est pas à jour.`,
        },
  );
  return checks;
}

const when = (d: Date) =>
  d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });

/** Tous les contrôles (console de la plateforme). Traverse les organisations : hors isolation des restaurants. */
export async function systemChecks(
  adminUserId: string,
  now: Date = new Date(),
  env: Record<string, string | undefined> = process.env,
  dbx: DB = defaultDb,
): Promise<Check[]> {
  await assertPlatformAdmin(adminUserId, dbx);
  return collectChecks(now, env, dbx);
}

/** Les mêmes contrôles sans personne connectée, pour le relevé des incidents par le planificateur (platform-incidents.ts). */
export async function collectChecks(
  now: Date = new Date(),
  env: Record<string, string | undefined> = process.env,
  dbx: DB = defaultDb,
): Promise<Check[]> {
  return withoutTenant(async () => {
    const checks = await coreChecks();
    // Planificateur
    const s = state();
    const placement = schedulerPlacement(env);
    if (placement === "worker")
      checks.push({
        code: "planificateur",
        label: "Planificateur (toutes les 15 min)",
        status: "inconnu",
        detail:
          "Tourne dans le conteneur des tâches planifiées (worker) : suivi par le signal de vie extérieur et deploy/watchdog.sh.",
      });
    else if (placement === "coupe")
      checks.push({
        code: "planificateur",
        label: "Planificateur (toutes les 15 min)",
        status: "inconnu",
        detail: "Désactivé sur cette instance (développement, test ou contrôle de déploiement).",
      });
    else if (!s.lastTickAt)
      checks.push({
        code: "planificateur",
        label: "Planificateur (toutes les 15 min)",
        status: "attention",
        detail: "Aucune passe depuis le démarrage (la première a lieu 1 minute après).",
      });
    else {
      const late = (now.getTime() - s.lastTickAt.getTime()) / 60_000;
      checks.push({
        code: "planificateur",
        label: "Planificateur (toutes les 15 min)",
        status: late > SCHEDULER_LATE_MINUTES ? "panne" : s.lastError ? "attention" : "ok",
        detail: `Dernière passe il y a ${Math.round(late)} min${s.durationMs !== null ? ` (${Math.round(s.durationMs / 1000)} s)` : ""}.${s.lastError ? ` Erreur : ${s.lastError}` : ""}`,
      });
    }
    // E-mails en retard. Ceux d'un client suspendu attendent exprès sa réactivation (mail.ts) : ce n'est pas un retard (C14-046).
    const O = schema.emailOutbox;
    const org = schema.organizations;
    const active = and(isNull(org.deletedAt), isNull(org.suspendedAt));
    // Seule l'annonce de la suspension part d'un client suspendu : bloquée, elle se signale aussi.
    const mailActive = or(active, and(isNull(org.deletedAt), eq(O.kind, SUSPENSION_KIND)));
    const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
    const lateBy = await dbx
      .select({ id: org.id, name: org.name, n: count(), first: sql<string>`min(${O.createdAt})` })
      .from(O)
      .innerJoin(org, eq(org.id, O.organizationId))
      .where(
        and(
          mailActive,
          eq(O.status, "en_attente"),
          lt(O.createdAt, new Date(now.getTime() - OUTBOX_LATE_MINUTES * 60_000)),
          gt(O.createdAt, daysAgo(STALE_DAYS)),
        ),
      )
      .groupBy(org.id, org.name)
      .orderBy(sql`count(*) DESC`, org.name);
    const late = lateBy.reduce((n, r) => n + r.n, 0);
    // Échecs définitifs : quelqu'un n'a pas reçu son e-mail. Rangés par restaurant (C14-011 : comptés mais sans alerte).
    // Un e-mail abandonné au bout de 7 jours compte aussi, le jour de son abandon : il disparaissait sans être signalé (C14-046).
    const failedBy = await dbx
      .select({ id: org.id, name: org.name, n: count(), last: sql<string>`max(${O.createdAt})` })
      .from(O)
      .innerJoin(org, eq(org.id, O.organizationId))
      .where(
        and(
          mailActive,
          eq(O.status, "echec"),
          or(
            gt(O.createdAt, daysAgo(1)),
            and(gt(O.createdAt, daysAgo(STALE_DAYS + 1)), like(O.lastError, `${STALE_REASON}%`)),
          ),
        ),
      )
      .groupBy(org.id, org.name)
      .orderBy(sql`count(*) DESC`, org.name);
    const failed = failedBy.reduce((n, r) => n + r.n, 0);
    checks.push({
      code: "emails",
      label: "E-mails",
      status: late > 0 || failed > 0 ? "attention" : "ok",
      detail: `${late} en file depuis plus d'une heure, ${failed} en échec définitif sur 24 h.`,
      // Les e-mails qui attendent sont nommés aussi : l'alerte s'affichait sans dire chez quel restaurant (C14-075).
      items: [
        ...failedBy.map((r) => ({
          label: r.name,
          detail: `${pluriel(r.n, "e-mail")} non envoyé${r.n > 1 ? "s" : ""}, dernier le ${when(new Date(r.last))}`,
          organizationId: r.id,
        })),
        ...lateBy.map((r) => ({
          label: r.name,
          detail: `${pluriel(r.n, "e-mail")} en attente depuis le ${when(new Date(r.first))}`,
          organizationId: r.id,
        })),
      ].slice(0, 10),
    });
    // Connecteurs : une connexion compte une fois, dans son état le plus grave (elle était comptée deux fois). Ni un compte
    // débranché exprès, ni un client suspendu : personne ne peut les rebrancher, l'alerte ne s'éteignait jamais (C14-046).
    const IC = schema.integrationConnections;
    const down = await dbx
      .select({
        id: org.id,
        name: org.name,
        provider: IC.provider,
        failures: IC.consecutiveFailures,
        status: IC.status,
        lastSyncAt: IC.lastSyncAt,
      })
      .from(IC)
      .innerJoin(org, eq(org.id, IC.organizationId))
      // Connexion désactivée ou retirée : ses anciens échecs ne sont plus un incident (C14-111).
      .where(
        and(
          active,
          notInArray(IC.status, ["disabled", "not_configured"]),
          or(gt(IC.consecutiveFailures, 0), eq(IC.status, "error")),
        ),
      )
      .orderBy(sql`${IC.consecutiveFailures} DESC`, org.name);
    const suspended = down.filter((c) => c.failures >= MAX_AUTO_FAILURES);
    const failing = down.filter((c) => c.failures > 0 && c.failures < MAX_AUTO_FAILURES);
    const errors = down.length - suspended.length - failing.length;
    checks.push({
      code: "connecteurs",
      label: "Connecteurs (tous les restaurants)",
      status: down.length ? "attention" : "ok",
      detail: `${failing.length} en reprise espacée, ${suspended.length} en essai quotidien, ${errors} en erreur.`,
      items: down.slice(0, 10).map((c) => ({
        label: c.name,
        detail: `${CONNECTORS.find((x) => x.provider === c.provider)?.name ?? c.provider} ${
          c.failures >= MAX_AUTO_FAILURES ? "en essai quotidien" : c.failures > 0 ? "en reprise espacée" : "en erreur"
        }, ${c.lastSyncAt ? `dernière lecture le ${when(c.lastSyncAt)}` : "jamais lu"}`,
        organizationId: c.id,
      })),
    });
    checks.push(await publicSourcesCheck(dbx, now));
    // Taille de la base (TECH-004) : les photos et documents sont dans la base ; au-delà du seuil, les passer en stockage objet.
    const size = await dbSizeCheck(dbx);
    checks.push(size);
    // Garde de la base (v0.497) : cloisonnement des restaurants et croissance des tables, contrôlés chaque nuit.
    checks.push(await dbGuardCheck(dbx, now));
    // Ressources de la machine (C14-013) : disque, mémoire et charge.
    checks.push(...(await serverResources()));
    // Antivirus des fichiers reçus (K-703) : ligne absente tant qu'il n'est pas installé.
    const av = await etatAntivirus(now, env);
    if (av) checks.push({ code: "antivirus", label: "Antivirus des fichiers reçus", ...av });
    // Plusieurs serveurs sur la même base (C12-125) : écoute entre serveurs et dossier commun, sinon des envois échouent.
    if (plusieursServeurs(env)) {
      const [ecoute, dossier] = [etatRelais(), await dossierPartageOk(env)];
      checks.push({
        code: "serveurs",
        label: "Plusieurs serveurs",
        status: ecoute && dossier ? "ok" : "panne",
        detail: `${ecoute ? "Les serveurs se préviennent entre eux" : "Les messages des autres serveurs n'arrivent pas"} ; ${
          dossier
            ? "dossier partagé accessible."
            : "dossier partagé absent ou fermé (ALTAIR_DOSSIER_PARTAGE) : un gros fichier envoyé peut échouer."
        }`,
      });
    }
    // Sauvegarde de la nuit et test de restauration du dimanche (C14-156) : ligne absente hors du serveur en ligne.
    const reports = await readBackupReports(env);
    if (reports) checks.push(backupCheck(reports, now));
    // Interrupteurs d'urgence du RUNBOOK oubliés en position « coupé » (C14-155).
    const switches = emergencySwitches(env, await ownerConnection(dbx));
    if (switches)
      checks.push({
        code: "interrupteurs",
        label: "Interrupteurs d'urgence",
        status: switches.status,
        detail: switches.parts.length
          ? `Resté coupé : ${switches.parts.join(" ; ")}. À remettre en marche une fois l'urgence passée.`
          : "Aucun actif : envois, tâches automatiques et protections en marche.",
        parts: switches.parts,
      });
    // Surveillance extérieure
    const hb = !!env.ALTAIR_HEARTBEAT_URL?.trim();
    checks.push({
      code: "exterieur",
      label: "Surveillance extérieure",
      status: hb ? "ok" : "attention",
      detail: hb
        ? "Signal de vie envoyé à chaque passe du planificateur."
        : "Aucun signal de vie configuré (ALTAIR_HEARTBEAT_URL) : une panne complète du serveur ne serait signalée par personne.",
    });
    return checks;
  });
}

/** Vrai si le site est connecté à la base avec un compte tout-puissant (retour d'urgence ALTAIR_APP_DB=off). Illisible : faux. */
async function ownerConnection(dbx: DB): Promise<boolean> {
  try {
    const r = await dbx.execute(sql`SELECT rolsuper AS on FROM pg_roles WHERE rolname = session_user`);
    return (r.rows[0] as { on?: unknown } | undefined)?.on === true;
  } catch {
    return false;
  }
}

/**
 * Seuil (Go) au-delà duquel les fichiers doivent sortir de la base vers un stockage objet (TECH-004, ADR-282) : les sauvegardes
 * complètes deviennent lentes et lourdes (une copie par jour sur le serveur, sur le PC et hors serveur).
 */
export const DB_SIZE_ALERT_GB = 20;

/** Ligne « Taille de la base » : taille réelle de la base courante (pg_database_size). */
export async function dbSizeCheck(dbx: DB = defaultDb, alertGb: number = DB_SIZE_ALERT_GB): Promise<Check> {
  const label = "Taille de la base";
  try {
    const r = await dbx.execute(sql`SELECT pg_database_size(current_database())::bigint AS bytes`);
    const bytes = Number((r.rows[0] as { bytes?: unknown } | undefined)?.bytes);
    if (!Number.isFinite(bytes)) return { code: "taille_base", label, status: "inconnu", detail: "Taille illisible." };
    return sizeCheckFromBytes(bytes, alertGb);
  } catch {
    return { code: "taille_base", label, status: "inconnu", detail: "Taille illisible." };
  }
}

/** Règle pure de la ligne « Taille de la base ». */
export function sizeCheckFromBytes(bytes: number, alertGb: number = DB_SIZE_ALERT_GB): Check {
  const gb = bytes / 1024 ** 3;
  const shown = gb < 1 ? `${Math.round(bytes / 1024 ** 2)} Mo` : `${gb.toFixed(1).replace(".", ",")} Go`;
  return gb >= alertGb
    ? {
        code: "taille_base",
        label: "Taille de la base",
        status: "attention",
        detail: `${shown} (seuil ${alertGb} Go) : sortir les photos et documents de la base vers un stockage objet (TECH-004, ADR-282).`,
      }
    : {
        code: "taille_base",
        label: "Taille de la base",
        status: "ok",
        detail: `${shown} (seuil d'alerte ${alertGb} Go).`,
      };
}

/** Statut global : la pire des lignes (inconnu ne compte pas). */
export function overall(checks: readonly Check[]): CheckStatus {
  if (checks.some((c) => c.status === "panne")) return "panne";
  if (checks.some((c) => c.status === "attention")) return "attention";
  return "ok";
}
