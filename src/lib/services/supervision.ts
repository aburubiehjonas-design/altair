/**
 * Supervision technique (P0 §22, K-013, ADR-185).
 *
 * Contrôles internes, sans service payant :
 * - base de données joignable et temps de réponse ;
 * - migrations : toutes celles du dépôt appliquées en base (l'incident du 30/11/2026 venait de migrations ignorées) ;
 * - planificateur : dernière passe de moins de 35 minutes (il tourne toutes les 15 minutes) ;
 * - e-mails en file depuis plus d'une heure ; connecteurs en échec ou suspendus.
 * Le résultat s'affiche dans la console de la plateforme (/plateforme). `/api/health` ne renvoie que « ok / dégradé ».
 *
 * Surveillance EXTÉRIEURE (gratuite, compte à ouvrir par le porteur) : un service de « signal de vie » (Healthchecks.io)
 * reçoit un appel à chaque passe du planificateur (ALTAIR_HEARTBEAT_URL), à chaque sauvegarde (BACKUP_HEARTBEAT_URL) et à
 * chaque test de restauration (RESTORE_HEARTBEAT_URL) ; il prévient par e-mail quand un signal manque. Un service de
 * surveillance de disponibilité (UptimeRobot) peut appeler /api/health toutes les 5 minutes. Rien n'est appelé sans ces réglages.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { and, count, eq, gt, lt, sql } from "drizzle-orm";
import { db as defaultDb, pool, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { MAX_AUTO_FAILURES } from "@/lib/integrations/health";
import { assertPlatformAdmin } from "./platform";

export type CheckStatus = "ok" | "attention" | "panne" | "inconnu";
export interface Check { code: string; label: string; status: CheckStatus; detail: string }

/* ── Planificateur : état de la dernière passe (même processus que le site) ── */
type SchedulerState = { lastTickAt: Date | null; lastError: string | null; durationMs: number | null };
const g = globalThis as { __altairSchedulerState?: SchedulerState };
const state = (): SchedulerState => (g.__altairSchedulerState ??= { lastTickAt: null, lastError: null, durationMs: null });

export function noteSchedulerTick(at: Date, durationMs: number, error: unknown) {
  const s = state();
  s.lastTickAt = at; s.durationMs = durationMs;
  s.lastError = error ? (error instanceof Error ? error.message : String(error)).slice(0, 300) : null;
  // Plusieurs copies de l'application (scripts/cluster-server.cjs) : la passe est relayée aux autres copies.
  if (typeof process.send === "function") process.send({ altairSchedulerTick: { at: at.toISOString(), durationMs, error: s.lastError } }, undefined, {}, () => undefined);
}

/** Passe faite par une autre copie de l'application, relayée par le processus parent. */
export function receiveSchedulerTick(m: unknown): boolean {
  const t = (m as { altairSchedulerTick?: { at?: unknown; durationMs?: unknown; error?: unknown } } | null)?.altairSchedulerTick;
  if (!t || typeof t.at !== "string") return false;
  const at = new Date(t.at);
  if (Number.isNaN(at.getTime())) return false;
  const s = state();
  if (s.lastTickAt && s.lastTickAt >= at) return false;
  s.lastTickAt = at; s.durationMs = typeof t.durationMs === "number" ? t.durationMs : null;
  s.lastError = typeof t.error === "string" ? t.error.slice(0, 300) : null;
  return true;
}
const gl = globalThis as { __altairTickListener?: boolean };
if (typeof process.send === "function" && typeof process.on === "function" && !gl.__altairTickListener) {
  gl.__altairTickListener = true;
  process.on("message", (m) => { receiveSchedulerTick(m); });
}

/** Signal de vie vers un service extérieur (Healthchecks.io ou équivalent) : jamais bloquant, jamais d'erreur levée. */
export async function pingHeartbeat(failed: boolean, env: Record<string, string | undefined> = process.env, fetcher: typeof fetch = fetch): Promise<boolean> {
  const url = env.ALTAIR_HEARTBEAT_URL?.trim();
  if (!url || !/^https:\/\/[^\s]+$/.test(url)) return false;
  try {
    const r = await fetcher(failed ? `${url.replace(/\/$/, "")}/fail` : url, { method: "GET", signal: AbortSignal.timeout(10_000) });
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
  try { await pool.query("SELECT 1"); } catch { dbOk = false; }
  const ms = Date.now() - t0;
  const checks: Check[] = [{
    code: "base", label: "Base de données", status: !dbOk ? "panne" : ms > 500 ? "attention" : "ok",
    detail: dbOk ? `Répond en ${ms} ms.` : "Injoignable.",
  }];
  const expected = expectedMigrations();
  const applied = dbOk ? await appliedMigrations() : null;
  checks.push(expected === null || applied === null
    ? { code: "migrations", label: "Migrations de la base", status: "inconnu", detail: "Comparaison impossible (journal ou table illisible)." }
    : { code: "migrations", label: "Migrations de la base", status: applied >= expected ? "ok" : "panne",
        detail: applied >= expected ? `${applied} migrations appliquées.` : `${applied} appliquées sur ${expected} : la base n'est pas à jour.` });
  return checks;
}

/** Tous les contrôles (console de la plateforme). Traverse les organisations : hors isolation des restaurants. */
export async function systemChecks(adminUserId: string, now: Date = new Date(), env: Record<string, string | undefined> = process.env, dbx: DB = defaultDb): Promise<Check[]> {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const checks = await coreChecks();
    // Planificateur
    const s = state();
    const off = env.NODE_ENV !== "production" || env.ALTAIR_SCHEDULER === "off";
    if (off) checks.push({ code: "planificateur", label: "Planificateur (toutes les 15 min)", status: "inconnu", detail: "Désactivé sur cette instance (développement, test ou contrôle de déploiement)." });
    else if (!s.lastTickAt) checks.push({ code: "planificateur", label: "Planificateur (toutes les 15 min)", status: "attention", detail: "Aucune passe depuis le démarrage (la première a lieu 1 minute après)." });
    else {
      const late = (now.getTime() - s.lastTickAt.getTime()) / 60_000;
      checks.push({ code: "planificateur", label: "Planificateur (toutes les 15 min)",
        status: late > SCHEDULER_LATE_MINUTES ? "panne" : s.lastError ? "attention" : "ok",
        detail: `Dernière passe il y a ${Math.round(late)} min${s.durationMs !== null ? ` (${Math.round(s.durationMs / 1000)} s)` : ""}.${s.lastError ? ` Erreur : ${s.lastError}` : ""}` });
    }
    // E-mails en retard
    const O = schema.emailOutbox;
    const [late] = await dbx.select({ n: count() }).from(O)
      .where(and(eq(O.status, "en_attente"), lt(O.createdAt, new Date(now.getTime() - OUTBOX_LATE_MINUTES * 60_000)), gt(O.createdAt, new Date(now.getTime() - 7 * 86_400_000))));
    const [failed] = await dbx.select({ n: count() }).from(O).where(and(eq(O.status, "echec"), gt(O.createdAt, new Date(now.getTime() - 86_400_000))));
    checks.push({ code: "emails", label: "E-mails", status: (late?.n ?? 0) > 0 ? "attention" : "ok",
      detail: `${late?.n ?? 0} en file depuis plus d'une heure, ${failed?.n ?? 0} en échec définitif sur 24 h.` });
    // Connecteurs
    const IC = schema.integrationConnections;
    const [conn] = await dbx.select({
      failing: sql<number>`count(*) filter (where ${IC.consecutiveFailures} > 0 and ${IC.consecutiveFailures} < ${MAX_AUTO_FAILURES})::int`,
      suspended: sql<number>`count(*) filter (where ${IC.consecutiveFailures} >= ${MAX_AUTO_FAILURES})::int`,
      errors: sql<number>`count(*) filter (where ${IC.status} = 'error')::int`,
    }).from(IC);
    const bad = (conn?.failing ?? 0) + (conn?.suspended ?? 0) + (conn?.errors ?? 0);
    checks.push({ code: "connecteurs", label: "Connecteurs (toutes organisations)", status: (conn?.suspended ?? 0) > 0 ? "attention" : bad ? "attention" : "ok",
      detail: `${conn?.failing ?? 0} en reprise espacée, ${conn?.suspended ?? 0} suspendu(s), ${conn?.errors ?? 0} en erreur.` });
    // Surveillance extérieure
    const hb = !!env.ALTAIR_HEARTBEAT_URL?.trim();
    checks.push({ code: "exterieur", label: "Surveillance extérieure", status: hb ? "ok" : "attention",
      detail: hb ? "Signal de vie envoyé à chaque passe du planificateur." : "Aucun signal de vie configuré (ALTAIR_HEARTBEAT_URL) : une panne complète du serveur ne serait signalée par personne." });
    return checks;
  });
}

/** Statut global : la pire des lignes (inconnu ne compte pas). */
export function overall(checks: readonly Check[]): CheckStatus {
  if (checks.some((c) => c.status === "panne")) return "panne";
  if (checks.some((c) => c.status === "attention")) return "attention";
  return "ok";
}
