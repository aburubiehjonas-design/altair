/**
 * Alertes de trésorerie envoyées (audit 360°, chantier 16, C16-114). Le « seuil d'alerte » réglé dans Trésorerie, la TVA proche et
 * les factures en retard ne prévenaient plus personne depuis le retrait des règles automatiques (v0.747) : il fallait ouvrir la
 * page. Une fois par jour au plus, entre 8 h et 20 h (Paris), une seule notification par restaurant, quand quelque chose est
 * nouveau. Rien si Pennylane n'a pas été relu depuis plus de trois jours : une facture payée serait annoncée en retard.
 *
 * Mémoire : le journal d'audit (action treasury.reminder), sans nouvelle table.
 */
import { and, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  isFresh,
  treasuryAlertsToSend,
  treasuryText,
  type SentTopic,
  type TreasuryAlert,
} from "@/lib/finance/treasury-reminders";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { chacun } from "@/lib/ops/chacun";
import { loadAccessContext, organisationOuverte } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith, reachedSomeone } from "@/lib/services/core/notification-commun";
import { cashPosition } from "@/lib/services/finance/cash-position";
import { overduePayables } from "@/lib/services/finance/payables";
import { todayParis } from "@/lib/web/scope";

export const TREASURY_KIND = "tresorerie_alerte";
const ACTION = "treasury.reminder";
const FROM_HOUR = 8,
  TO_HOUR = 20;
const STALE_MS = 3 * 86_400_000;

/**
 * Prévision des restaurants dont Pennylane a été relu depuis trois jours, pour « À faire » (C08-170) : la même que la cloche.
 * Les autres sont absents, rien n'est affirmé sur des soldes anciens, et la prévision, lourde, n'est pas calculée pour eux.
 */
export async function freshCashPositions(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  now: Date,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.view");
  if (!establishmentIds.length) return [];
  const rows = await dbx
    .selectDistinct({ id: C.establishmentId })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        inArray(C.establishmentId, establishmentIds),
        eq(C.provider, "pennylane"),
        isNotNull(C.secretEnc),
        gte(C.lastSyncAt, new Date(now.getTime() - STALE_MS)),
      ),
    );
  return Promise.all(rows.map(async (r) => ({ id: r.id!, position: await cashPosition(ctx, r.id!, today, 30, dbx) })));
}

const E = schema.establishments,
  O = schema.organizations,
  C = schema.integrationConnections,
  L = schema.auditLog;

/** Dernier jour contrôlé par restaurant : la prévision est lourde, une fois par jour suffit (refait après un redémarrage). */
const checked = new Map<string, string>();

export async function runTreasuryReminders(
  now = new Date(),
  opts: { hour?: number; force?: boolean } = {},
  dbx: DB = defaultDb,
): Promise<number> {
  if (opts.hour !== undefined && (opts.hour < FROM_HOUR || opts.hour > TO_HOUR)) return 0;
  const today = todayParis(now);
  // Pennylane relié et lu récemment : les soldes et l'état des factures sont à jour.
  const places = await dbx
    .selectDistinct({ org: E.organizationId, est: E.id, name: E.name, packs: O.modulePacks })
    .from(C)
    .innerJoin(E, eq(E.id, C.establishmentId))
    .innerJoin(O, eq(O.id, E.organizationId))
    .where(
      and(
        eq(C.provider, "pennylane"),
        isNotNull(C.secretEnc),
        gte(C.lastSyncAt, new Date(now.getTime() - STALE_MS)),
        eq(O.isDemo, false),
        organisationOuverte(E.organizationId),
      ),
    );
  let sent = 0;
  const suite = chacun("alertes de trésorerie");
  for (const p of places) {
    if (!opts.force && checked.get(p.est) === today) continue;
    if (!moduleVisible("banque", viewOf({ modulePacks: p.packs }))) continue;
    try {
      if (await remind(p, today, now, dbx)) sent++;
      checked.set(p.est, today);
    } catch (e) {
      // Un restaurant en échec n'empêche pas les autres d'être prévenus ; il est repris au passage suivant.
      suite.rater(`établissement ${p.est}`, e);
    }
  }
  suite.conclure();
  return sent;
}

async function remind(p: { org: string; est: string; name: string }, today: string, now: Date, dbx: DB) {
  const href = `/banque?e=${p.est}`;
  const users: string[] = [];
  let alerts: TreasuryAlert[] | null = null;
  // Même droits que la tâche « factures en retard » de l'accueil : la prévision est la même pour tous, calculée une fois.
  for (const userId of await membersWith(dbx, p.org, "bank.manage", p.est)) {
    const ctx = await loadAccessContext(userId, p.org, dbx);
    if (!ctx || !hasPermission(ctx, "bank.view") || !hasPermission(ctx, "finance.view")) continue;
    users.push(userId);
    alerts ??= treasuryAlertsToSend(
      await cashPosition(ctx, p.est, today, 30, dbx),
      await overduePayables(ctx, [p.est], today, dbx),
    );
  }
  if (!users.length || !alerts) return false;
  const list = alerts;
  return dbx.transaction(async (tx) => {
    // Deux passages du planificateur en même temps : un seul envoie.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${ACTION}:${p.est}`}))`);
    const settle = () => settleNotifications(tx, p.org, { kinds: [TREASURY_KIND], href });
    if (!list.length) {
      await settle();
      return false;
    }
    const rows = await tx
      .select({ after: L.after, at: L.createdAt })
      .from(L)
      .where(
        and(
          eq(L.organizationId, p.org),
          eq(L.entityType, "establishment"),
          eq(L.entityId, p.est),
          eq(L.action, ACTION),
        ),
      );
    const before: SentTopic[] = rows.flatMap((r) =>
      ((r.after as { alerts?: { topic: string; refs: string[] }[] } | null)?.alerts ?? []).map((a) => ({
        topic: a.topic,
        refs: a.refs,
        at: new Date((r.after as { at?: string }).at ?? r.at),
      })),
    );
    const fresh = list.filter((a) => isFresh(a, before, now));
    if (!fresh.length) return false;
    // Le nouveau message redit tout ce qui attend et remplace le précédent.
    await settle();
    const r = await dispatchNotification(tx, p.org, users, {
      category: "tresorerie",
      kind: TREASURY_KIND,
      ...treasuryText([...fresh, ...list.filter((a) => !fresh.includes(a))], p.name),
      href,
      establishmentId: p.est,
    });
    // Sujet coupé par tous : rien n'est noté, l'alerte partira s'il est rallumé.
    if (!reachedSomeone(r)) return false;
    await writeAudit(tx, {
      organizationId: p.org,
      userId: null,
      action: ACTION,
      entityType: "establishment",
      entityId: p.est,
      establishmentId: p.est,
      after: { at: now.toISOString(), alerts: fresh.map((a) => ({ topic: a.topic, refs: a.refs })) },
      source: "planificateur",
    });
    return true;
  });
}
