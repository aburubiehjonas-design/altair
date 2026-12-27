/**
 * Intégrité du journal d'audit (TRA-001) : chaque ligne porte l'empreinte SHA-256 de la précédente, posée en base par
 * le déclencheur `altair_audit_chain` (migration « registres inviolables »). La vérification recalcule toute la chaîne
 * de l'organisation et signale la première ligne manquante ou modifiée. Lecture seule : rien n'est écrit.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";

/**
 * `last` : dernière ligne (numéro et début d'empreinte). La suppression des DERNIÈRES lignes ne casse pas la chaîne :
 * elle se voit en comparant à une vérification précédente (numéro plus petit ou empreinte différente).
 */
export interface AuditChainStatus {
  ok: boolean;
  lines: number;
  broken: { seq: number | null; reason: string } | null;
  last: { seq: number; hash: string } | null;
  checkedAt: Date;
}

export async function verifyAuditChain(ctx: AccessContext, dbx: DB = defaultDb): Promise<AuditChainStatus> {
  assertPermission(ctx, "audit.view");
  const [bad, count, last] = await Promise.all([
    dbx.execute<{ chain_seq: string | null; reason: string }>(
      sql`SELECT chain_seq, reason FROM altair_audit_verify(${ctx.organizationId})`,
    ),
    dbx.execute<{ n: string }>(sql`SELECT count(*)::text AS n FROM audit_log WHERE chain_key = ${ctx.organizationId}`),
    dbx.execute<{ s: string; h: string }>(
      sql`SELECT chain_seq::text AS s, row_hash AS h FROM audit_log WHERE chain_key = ${ctx.organizationId} ORDER BY chain_seq DESC LIMIT 1`,
    ),
  ]);
  const b = bad.rows[0],
    l = last.rows[0];
  return {
    ok: !b,
    lines: Number(count.rows[0]?.n ?? 0),
    broken: b ? { seq: b.chain_seq === null ? null : Number(b.chain_seq), reason: b.reason } : null,
    last: l ? { seq: Number(l.s), hash: l.h.slice(0, 16) } : null,
    checkedAt: new Date(),
  };
}

/**
 * Contrôle de la nuit (v0.462, lot 2 Base de données, ADR-289) : chaque organisation, une fois par jour à partir de
 * 3 h (Paris), recalcule sa chaîne et compare sa fin au contrôle précédent : la ligne vue la dernière fois doit encore
 * exister avec la même empreinte, sinon des lignes ont été supprimées ou réécrites à la fin. Un problème prévient tout de
 * suite les membres qui ont le droit « audit.view » (sujet « Sécurité du compte », toujours affiché dans ALTAIR).
 * Lecture seule sur le journal ; seul le résultat est ajouté dans `audit_chain_checks`. Ne lève jamais.
 */
export const AUDIT_CHECK_HOUR = 3;
const DAY_MS = 20 * 3600_000;
/**
 * Durée d'un passage (C12-005) : au-delà, les sociétés restantes attendent le passage suivant, 15 minutes plus tard, pour
 * ne pas retarder les alertes HACCP et les e-mails de la même passe. L'ordre est tiré au hasard : une société dont le
 * contrôle échoue ne passe pas toujours devant les autres.
 */
export const AUDIT_CHECK_BUDGET_MS = 60_000;

type Check = typeof schema.auditChainChecks.$inferSelect;

/** `alerter` part dans la même transaction que le résultat : un échec de l'alerte laisse le contrôle à refaire au passage suivant (C16-239). */
export async function checkOneChain(
  organizationId: string,
  now: Date,
  dbx: DB = defaultDb,
  alerter?: (tx: Parameters<Parameters<DB["transaction"]>[0]>[0], broken: Check) => Promise<void>,
) {
  const C = schema.auditChainChecks;
  const t0 = Date.now();
  const [bad, count, last, prev] = await Promise.all([
    // Une longue chaîne dépasse le délai de 30 s des pages : le contrôle de la nuit a le sien.
    dbx.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5min'`);
      return tx.execute<{ chain_seq: string | null; reason: string }>(
        sql`SELECT chain_seq, reason FROM altair_audit_verify(${organizationId})`,
      );
    }),
    dbx.execute<{ n: string }>(sql`SELECT count(*)::text AS n FROM audit_log WHERE chain_key = ${organizationId}`),
    dbx.execute<{ s: string; h: string }>(
      sql`SELECT chain_seq::text AS s, row_hash AS h FROM audit_log WHERE chain_key = ${organizationId} ORDER BY chain_seq DESC LIMIT 1`,
    ),
    dbx
      .select()
      .from(C)
      .where(and(eq(C.organizationId, organizationId), eq(C.ok, true)))
      .orderBy(desc(C.checkedAt))
      .limit(1),
  ]);
  const b = bad.rows[0],
    l = last.rows[0],
    p = prev[0];
  let brokenSeq: number | null = b ? (b.chain_seq === null ? null : Number(b.chain_seq)) : null;
  let reason: string | null = b ? b.reason : null;
  if (!reason && p?.lastSeq) {
    const [seen] = (
      await dbx.execute<{ h: string }>(
        sql`SELECT row_hash AS h FROM audit_log WHERE chain_key = ${organizationId} AND chain_seq = ${p.lastSeq}`,
      )
    ).rows;
    if (!seen) {
      brokenSeq = p.lastSeq;
      reason = "dernières lignes supprimées depuis le contrôle précédent";
    } else if (seen.h !== p.lastHash) {
      brokenSeq = p.lastSeq;
      reason = "fin de la chaîne réécrite depuis le contrôle précédent";
    }
  }
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(C)
      .values({
        organizationId,
        checkedAt: now,
        ok: !reason,
        lines: Number(count.rows[0]?.n ?? 0),
        lastSeq: l ? Number(l.s) : null,
        lastHash: l?.h ?? null,
        brokenSeq,
        reason,
        durationMs: Date.now() - t0,
      })
      .returning();
    if (!row!.ok) await alerter?.(tx, row!);
    return row!;
  });
}

type PlatformChain = "intact" | "altere" | "impossible";

export async function runAuditChainChecks(
  now = new Date(),
  opts: { hour?: number; force?: boolean; budgetMs?: number } = {},
  dbx: DB = defaultDb,
) {
  const out = {
    checked: 0,
    broken: 0,
    left: 0,
    failed: 0,
    platformOk: null as boolean | null,
    platform: null as null | PlatformChain,
  };
  if (!opts.force && (opts.hour ?? AUDIT_CHECK_HOUR) < AUDIT_CHECK_HOUR) return out;
  const C = schema.auditChainChecks;
  const orgs = await dbx
    .select({ id: schema.organizations.id })
    .from(schema.organizations)
    .where(
      sql`NOT EXISTS (SELECT 1 FROM ${C} c WHERE c.organization_id = ${schema.organizations.id} AND c.checked_at > ${new Date(now.getTime() - DAY_MS)})`,
    )
    .orderBy(sql`random()`);
  if (orgs.length === 0) return out;
  const t0 = Date.now();
  for (const [i, o] of orgs.entries()) {
    if (Date.now() - t0 >= (opts.budgetMs ?? AUDIT_CHECK_BUDGET_MS)) {
      out.left = orgs.length - i;
      break;
    }
    try {
      const r = await checkOneChain(o.id, now, dbx, async (tx, b) => {
        await dispatchNotification(tx, o.id, await membersWith(tx, o.id, "audit.view"), {
          category: "securite",
          kind: "journal_altere",
          title: "Journal d'audit : contrôle de la nuit en échec",
          body: `${b.reason}${b.brokenSeq === null ? "" : ` (ligne n° ${b.brokenSeq})`}. Prévenez l'exploitant : la dernière sauvegarde fait foi.`,
          href: "/administration/journal",
        });
      });
      out.checked++;
      if (!r.ok) out.broken++;
    } catch (e) {
      out.failed++;
      console.error(`[audit] contrôle de la chaîne en échec pour ${o.id}`, e);
    }
  }
  // Dernier passage de la nuit : la chaîne des lignes sans restaurant (administration, clients supprimés).
  if (out.left === 0) {
    out.platformOk = await checkPlatformChain(dbx);
    out.platform = out.platformOk === null ? "impossible" : out.platformOk ? "intact" : "altere";
  }
  return out;
}

/**
 * Chaîne « plateforme » (C12-008) : aucune société n'est à prévenir, une anomalie part donc dans le journal des erreurs du
 * serveur (Sentry). Ne lève jamais ; null : contrôle impossible.
 */
async function checkPlatformChain(dbx: DB): Promise<boolean | null> {
  try {
    const bad = await dbx.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5min'`);
      return tx.execute<{ chain_seq: string | null; reason: string }>(
        sql`SELECT chain_seq, reason FROM altair_audit_verify('plateforme')`,
      );
    });
    const b = bad.rows[0];
    if (!b) return true;
    console.error(`[audit] journal de la plateforme altéré : ${b.reason} (ligne n° ${b.chain_seq ?? "inconnue"})`);
    return false;
  } catch (e) {
    console.error("[audit] contrôle du journal de la plateforme en échec", e);
    return null;
  }
}

/** Dernier contrôle de la nuit, pour l'écran du journal. */
export async function lastChainCheck(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "audit.view");
  const C = schema.auditChainChecks;
  const [r] = await dbx
    .select()
    .from(C)
    .where(eq(C.organizationId, ctx.organizationId))
    .orderBy(desc(C.checkedAt))
    .limit(1);
  return r ?? null;
}
