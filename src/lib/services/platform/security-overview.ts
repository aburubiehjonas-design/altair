/**
 * Tableau de bord sécurité de l'administrateur ALTAIR (audit cyber v0.610, CY-16) : ce qui se passe sur les comptes
 * de toute la plateforme, en lecture seule, sans donnée personnelle des salariés ni des clients des restaurants.
 * - échecs de connexion et de double authentification (table de limitation, fenêtre glissante d'un jour) ;
 * - événements sensibles des 7 derniers jours au journal d'audit (rafales, comptes visés, droits, exports, assistance) ;
 * - dernières assistances ALTAIR avec leur motif.
 * Traverse toutes les organisations : réservé au super-administrateur, lu hors cloisonnement (withoutTenant).
 */
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { countAll } from "@/lib/services/core/auth";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import { cleanAssistanceReason } from "@/lib/platform/texte";

/** Semaines d'avant auxquelles la semaine en cours est comparée. */
const HABIT_WEEKS = 4;

/**
 * Événements suivis, dans l'ordre d'affichage : [action du journal, libellé, à surveiller si plus de N en 7 jours]. À partir
 * de `COURANT`, l'événement est normal en soi et grandit avec le nombre de restaurants : il faut aussi deux fois l'habitude.
 */
const SECURITY_EVENTS: readonly [string, string, number][] = [
  ["auth.login_burst", "Rafales d'échecs de connexion sur la plateforme", 0],
  ["auth.account_targeted", "Comptes visés par des essais répétés", 0],
  ["auth.mfa_failed", "Codes de double authentification refusés", 3],
  ["auth.recovery_code_used", "Codes de secours utilisés", 0],
  ["account.mfa_disabled", "Doubles authentifications désactivées", 0],
  ["auth.suspended", "Connexions refusées à un compte suspendu", 0],
  ["auth.new_device", "Connexions depuis un nouvel appareil", 50],
  ["platform.account_email", "E-mails de connexion corrigés par ALTAIR", 3],
  ["member.permissions", "Droits d'un membre changés", 20],
  ["member.transfer_ownership", "Propriété d'un compte transférée", 0],
  ["platform.client_owner", "Propriétaires changés par ALTAIR", 0],
  ["member.remove", "Membres retirés", 20],
  ["organization.export", "Exports complets d'un compte", 2],
  ["file.infected", "Fichiers refusés par l'antivirus", 0],
  ["employee.reveal_sensitive", "NIR ou IBAN affichés en clair", 30],
  ["platform.assistance_start", "Assistances ALTAIR ouvertes", 20],
];

const COURANT = 20;
export const securityWatch = (count: number, limit: number, usual: number) =>
  count > limit && (limit < COURANT || count > 2 * usual);

type SecurityOverview = {
  failedLogins: { hour: number; day: number };
  failedMfa: { day: number };
  /** `usual` : moyenne par semaine sur les 4 semaines d'avant. */
  events: { action: string; label: string; count: number; usual: number; watch: boolean }[];
  assistances: {
    at: Date;
    organizationId: string | null;
    organization: string;
    admin: string;
    reason: string | null;
  }[];
  nextVersion: string | null;
};

export async function securityOverview(adminUserId: string, dbx: DB = defaultDb): Promise<SecurityOverview> {
  await assertPlatformAdmin(adminUserId, dbx);
  // Lecture de toutes les organisations : console du super-administrateur (voir l'en-tête).
  return withoutTenant(async () => {
    const [hour, day, mfa] = await Promise.all([
      countAll("login", 60, dbx),
      countAll("login", 1440, dbx),
      countAll("mfa", 1440, dbx),
    ]);
    const l = schema.auditLog;
    const since = new Date(Date.now() - 7 * 86_400_000);
    const counts = await dbx
      .select({
        action: l.action,
        n: sql<number>`count(*) FILTER (WHERE ${l.createdAt} > ${since})::int`,
        before: sql<number>`count(*) FILTER (WHERE ${l.createdAt} <= ${since})::int`,
      })
      .from(l)
      .where(
        and(
          gt(l.createdAt, new Date(since.getTime() - HABIT_WEEKS * 7 * 86_400_000)),
          inArray(
            l.action,
            SECURITY_EVENTS.map((e) => e[0]),
          ),
        ),
      )
      .groupBy(l.action);
    const by = new Map(counts.map((c) => [c.action, c]));
    const rows = await dbx
      .select({
        at: l.createdAt,
        organizationId: sql<
          string | null
        >`CASE WHEN ${schema.organizations.deletedAt} IS NULL THEN ${schema.organizations.id} END`,
        organization: schema.organizations.name,
        admin: schema.users.displayName,
        after: l.after,
      })
      .from(l)
      .leftJoin(schema.organizations, eq(schema.organizations.id, l.organizationId))
      .leftJoin(schema.users, eq(schema.users.id, l.userId))
      .where(eq(l.action, "platform.assistance_start"))
      .orderBy(desc(l.createdAt))
      .limit(10);
    return {
      failedLogins: { hour, day },
      failedMfa: { day: mfa },
      events: SECURITY_EVENTS.map(([action, label, limit]) => {
        const count = by.get(action)?.n ?? 0;
        const usual = Math.round((by.get(action)?.before ?? 0) / HABIT_WEEKS);
        return { action, label, count, usual, watch: securityWatch(count, limit, usual) };
      }),
      assistances: rows.map((r) => ({
        at: r.at,
        organizationId: r.organizationId,
        organization: r.organization ?? "Compte supprimé",
        admin: r.admin ?? "Administrateur ALTAIR",
        reason: cleanAssistanceReason((r.after as { motif?: unknown } | null)?.motif),
      })),
      nextVersion: nextVersion(),
    };
  });
}

/** Version de Next.js installée (moteur du site), comparée au plancher de sécurité dans tests/unit/versions-securite.test.ts. */
function nextVersion(): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- lecture du package.json installé, sans le compiler.
    return (require("next/package.json") as { version?: string }).version ?? null;
  } catch {
    return null;
  }
}
