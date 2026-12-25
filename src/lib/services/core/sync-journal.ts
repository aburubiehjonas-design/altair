/**
 * Journal des synchronisations et reprise espacée, communs à tous les connecteurs (P0 §22, ADR-183).
 * Une ligne integration_sync_runs par lecture (manuelle ou automatique), avec compteurs et erreurs en français ;
 * après un échec, prochain essai à 15 min, 30 min, 1 h, 2 h… (plafonné), puis une fois par jour après
 * MAX_AUTO_FAILURES échecs consécutifs. Pennylane suit déjà cette règle
 * (services/pennylane.ts) ; les réservations des plateformes l'utilisent depuis la v0.165.
 */
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { nextSyncAfter, type SyncOutcome } from "@/lib/integrations/health";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Conn = {
  id: string;
  organizationId: string;
  establishmentId: string | null;
  provider: string;
  consecutiveFailures: number;
};

/**
 * Connexion telle qu'elle était au début de la lecture (audit 360° C12-017) : même accès, pas coupée. Une lecture dure de
 * quelques secondes à plusieurs minutes ; si la personne déconnecte ou change la clé pendant ce temps, elle a le dernier mot.
 */
export function connexionInchangee(c: { id: string; organizationId: string; secretEnc: string | null }) {
  const IC = schema.integrationConnections;
  return and(
    eq(IC.id, c.id),
    eq(IC.organizationId, c.organizationId),
    ne(IC.status, "disabled"),
    c.secretEnc === null ? isNull(IC.secretEnc) : eq(IC.secretEnc, c.secretEnc),
  );
}

/** Relit la connexion en la tenant jusqu'à la fin de la transaction ; null si elle a été coupée ou reliée autrement. */
export async function connexionTenue(tx: Tx, c: Parameters<typeof connexionInchangee>[0]) {
  const [ligne] = await tx.select().from(schema.integrationConnections).where(connexionInchangee(c)).for("update");
  return ligne ?? null;
}

/**
 * À prendre avant de lire puis créer une connexion commune à tous les établissements (boîte d'envoi, compte Google). L'index
 * unique ne la protège pas : pour PostgreSQL, deux établissements vides sont différents. Deux propriétaires qui reliaient au
 * même instant laissaient deux connexions, et déconnecter n'en retirait qu'une (C12-096).
 */
export async function connexionCommuneTenue(tx: Tx, organizationId: string, provider: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`connexion:${organizationId}:${provider}`}))`);
}

/** Plafond du délai entre deux essais pour un connecteur lu toutes les 15 minutes (heures). */
export const RETRY_CAP_HOURS = 6;

/** Connexion dont la reprise automatique attend encore (délai après échec). */
export function retryPending(c: { nextSyncAt: Date | null; consecutiveFailures: number }, now: Date): boolean {
  return c.consecutiveFailures > 0 && !!c.nextSyncAt && c.nextSyncAt > now;
}

/**
 * Enregistre le résultat d'une lecture : ligne d'historique + santé de la connexion (échecs consécutifs, prochain essai).
 * Une lecture réussie (même manuelle) remet le compteur à zéro et relance la synchronisation automatique.
 */
export async function recordSyncRun(
  dbx: DB | Tx,
  c: Conn,
  run: {
    trigger: "manual" | "auto";
    outcome: SyncOutcome;
    startedAt: Date;
    finishedAt?: Date;
    userId?: string | null;
    counts?: Record<string, number>;
    errors?: Record<string, string>;
    retryCapHours?: number;
  },
): Promise<{ consecutiveFailures: number; nextSyncAt: Date | null }> {
  const failed = run.outcome === "error";
  const consecutiveFailures = failed ? c.consecutiveFailures + 1 : 0;
  const finished = run.finishedAt ?? new Date();
  const nextSyncAt = failed
    ? nextSyncAfter(finished, true, run.retryCapHours ?? RETRY_CAP_HOURS, consecutiveFailures)
    : null;
  await dbx
    .update(schema.integrationConnections)
    .set({ consecutiveFailures, nextSyncAt })
    // Coupée pendant la lecture : rien n'est reprogrammé (C12-036).
    .where(and(eq(schema.integrationConnections.id, c.id), ne(schema.integrationConnections.status, "disabled")));
  await dbx.insert(schema.integrationSyncRuns).values({
    organizationId: c.organizationId,
    establishmentId: c.establishmentId,
    provider: c.provider,
    trigger: run.trigger,
    outcome: run.outcome,
    startedAt: run.startedAt,
    finishedAt: finished,
    userId: run.userId ?? null,
    counts: run.counts ?? {},
    errors: run.errors ?? {},
  });
  return { consecutiveFailures, nextSyncAt };
}
