import { noticeDisconnected } from "@/lib/services/account/owner-notices";
import { eq, and, ne, isNotNull, sql, inArray } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { encryptionAvailable, seal } from "@/lib/auth/secret-box";
import { openPennylaneToken } from "@/lib/pennylane/token";
import { type Fetcher, PennylaneError, parseMe, pennylaneGet } from "@/lib/pennylane/client";
import { parseDiagnostic } from "@/lib/pennylane/diagnostic";
import { pannePassagere } from "@/lib/integrations/health";
import { writeAudit } from "@/lib/services/core/audit";
import { connexionInchangee } from "@/lib/services/core/sync-journal";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";
import {
  connection,
  type PennylaneConfig,
  parisDay,
  PENNYLANE_PROVIDER,
  mergeConfig,
} from "@/lib/services/finance/pennylane-commun";
import { biensRattaches, type TraceDeconnexion } from "@/lib/services/finance/pennylane-societe";
import { travailSurPieces, type TravailPennylane } from "@/lib/services/finance/pennylane-reprise";
import { reclasserAvisPaiement } from "@/lib/services/purchasing/avis-paiement-reprise";
import { syncPennylane } from "@/lib/services/finance/pennylane";

/** Réglages affichables (jamais le jeton, seulement ses 4 derniers caractères). */
export async function getPennylaneSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.view");
  const c = await connection(ctx, establishmentId, dbx);
  const cfg = (c?.publicConfig ?? {}) as Partial<PennylaneConfig>;
  return {
    status: c?.status ?? "not_configured",
    hasToken: !!c?.secretEnc,
    companyName: cfg.companyName ?? null,
    tokenHint: cfg.tokenHint ?? null,
    readOnlyToken: cfg.readOnlyToken === true,
    tokenSavedAt: cfg.tokenSavedAt ?? null,
    lastSyncAt: c?.lastSyncAt ?? null,
    lastError: c?.lastError ?? null,
    lastSync: cfg.lastSync ?? {},
    diagnostic: parseDiagnostic(cfg.lastDiagnostic),
  };
}

/**
 * Enregistre le jeton (chiffré), puis vérifie l'accès avec GET /me et lance une première lecture.
 * Remplacement d'un jeton (C19-051) : le nouveau est essayé d'abord. Refusé, l'ancien reste en place ; d'une autre société
 * Pennylane, il est refusé, sinon les factures des deux sociétés se mélangeraient.
 */
export const savePennylaneToken = recommenceSiDoublon(savePennylaneTokenUneFois);
async function savePennylaneTokenUneFois(
  ctx: AccessContext,
  establishmentId: string,
  rawToken: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
  opts: { wait?: boolean } = {},
) {
  assertPermission(ctx, "connect.manage");
  const token = rawToken.trim();
  if (!/^[\w.~+/=-]{20,500}$/.test(token))
    throw new PennylaneError("Clé Pennylane invalide : copiez-la en entier, sans espace.");
  if (!encryptionAvailable())
    throw new PennylaneError(
      "Rien n'a été enregistré : la protection des mots de passe est arrêtée. Prévenez ALTAIR depuis l'aide.",
    );
  const existing = await connection(ctx, establishmentId, dbx);
  const old = existing?.secretEnc && existing.status !== "disabled" ? (existing.publicConfig as PennylaneConfig) : null;
  if (old?.companyId) {
    let me: ReturnType<typeof parseMe>;
    try {
      me = parseMe(await pennylaneGet(token, "/me", {}, fetcher));
    } catch (e) {
      if (!(e instanceof PennylaneError)) throw e;
      return { ok: false, error: e.message, companyName: null, synced: null, background: false, kept: true };
    }
    if (me.companyId && me.companyId !== old.companyId)
      throw new PennylaneError(
        `Cette clé est celle de « ${me.companyName ?? "une autre société"} », alors que cet établissement est relié à « ${old.companyName ?? "une autre société"} ». Rien n'a été changé. Pour changer de société, déconnectez d'abord Pennylane, puis collez cette clé.`,
      );
  }
  const values = {
    status: "pending_verification" as const,
    secretEnc: seal(token),
    lastError: null,
    consecutiveFailures: 0,
    // Vraies données 18/12/2026 : relu tout seul chaque jour dès le jeton enregistré (aucune case à cocher).
    autoSync: true,
    publicConfig: {
      companyId: null,
      companyName: null,
      // Même société : ce qui a déjà été lu reste affiché pendant la relecture complète.
      ...(old?.companyId ? { ...old, fullSyncAt: undefined } : {}),
      tokenHint: token.slice(-4),
      tokenSavedAt: parisDay(new Date()),
      readOnlyToken: false,
    } satisfies PennylaneConfig,
  };
  await dbx.transaction(async (tx) => {
    if (existing)
      await tx
        .update(schema.integrationConnections)
        .set(values)
        .where(eq(schema.integrationConnections.id, existing.id));
    else
      await tx
        .insert(schema.integrationConnections)
        .values({ organizationId: ctx.organizationId, establishmentId, provider: PENNYLANE_PROVIDER, ...values });
    if (!old?.companyId) await reclasserAvisPaiement(tx, ctx.organizationId, establishmentId);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.configure",
      entityType: "integration",
      entityId: null,
      after: { establishmentId, tokenHint: token.slice(-4) },
    });
  });
  const test = await testPennylane(ctx, establishmentId, dbx, fetcher);
  if (!test.ok) return { ...test, synced: null, background: false, kept: false };
  // Une lecture commencée avec l'ancien jeton refuse celle-ci (C12-036) : le planificateur la reprend alors aussitôt.
  await dbx
    .update(schema.integrationConnections)
    .set({ nextSyncAt: new Date() })
    .where(
      and(
        eq(schema.integrationConnections.organizationId, ctx.organizationId),
        eq(schema.integrationConnections.provider, PENNYLANE_PROVIDER),
        eq(schema.integrationConnections.establishmentId, establishmentId),
        eq(schema.integrationConnections.secretEnc, values.secretEnc),
      ),
    );
  // Audit Finance F-08 : la première lecture (toutes les pièces, lignes, catégories, PDF) peut dépasser la minute ;
  // elle continue seule après la réponse, pour ne jamais couper la page. Les tests l'attendent (fetcher fourni).
  if (fetcher || opts.wait || process.env.ALTAIR_PENNYLANE_TRANSPORT === "mock")
    return { ...test, synced: await syncPennylane(ctx, establishmentId, dbx, fetcher), background: false, kept: false };
  void syncPennylane(ctx, establishmentId, dbx).catch((e) => console.error("[pennylane] première lecture", e));
  return { ...test, synced: null, background: true, kept: false };
}

/** Vérifie le jeton (GET /me) : statut « Connecté » ou « En erreur », nom de la société Pennylane retenu. */
export async function testPennylane(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<{ ok: boolean; error: string | null; companyName: string | null }> {
  assertPermission(ctx, "connect.manage");
  const c = await connection(ctx, establishmentId, dbx);
  if (!c?.secretEnc) throw new PennylaneError("Aucune clé Pennylane enregistrée.");
  try {
    const me = parseMe(await pennylaneGet(openPennylaneToken(c.secretEnc), "/me", {}, fetcher));
    // Audit Finance FI-09 (v0.599) : une société Pennylane ne se relie qu'à un établissement, sinon ses factures, ses
    // opérations et ce qui reste à payer seraient comptés deux fois dans la vue « Tous les établissements ».
    if (me.companyId) {
      const IC = schema.integrationConnections;
      const [twin] = await dbx
        .select({ name: schema.establishments.name })
        .from(IC)
        .innerJoin(schema.establishments, eq(schema.establishments.id, IC.establishmentId))
        .where(
          and(
            eq(IC.organizationId, ctx.organizationId),
            eq(IC.provider, PENNYLANE_PROVIDER),
            ne(IC.id, c.id),
            isNotNull(IC.secretEnc),
            ne(IC.status, "disabled"),
            sql`${IC.publicConfig}->>'companyId' = ${me.companyId}`,
          ),
        )
        .limit(1);
      if (twin)
        throw new PennylaneError(
          `Cette société Pennylane est déjà reliée à « ${twin.name} ». Une société Pennylane se relie à un seul établissement : sinon ses factures seraient comptées deux fois.`,
        );
    }
    await dbx.transaction(async (tx) => {
      await tx
        .update(schema.integrationConnections)
        .set({
          status: "connected",
          lastError: null,
          // Seuls ces deux champs sont écrits : une lecture en cours a pu compléter le reste entre-temps (C19-052).
          publicConfig: mergeConfig({ companyId: me.companyId, companyName: me.companyName }),
        })
        .where(connexionInchangee(c));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "pennylane.test",
        entityType: "integration",
        after: { ok: true, company: me.companyName },
      });
    });
    return { ok: true, error: null, companyName: me.companyName };
  } catch (e) {
    const error = e instanceof PennylaneError ? e.message : "Erreur technique pendant le test.";
    if (!(e instanceof PennylaneError)) console.error("[pennylane] test", e);
    // Pennylane en panne une minute : la comptabilité reliée le reste (C07-052).
    await dbx.transaction(async (tx) => {
      if (!(c.status === "connected" && e instanceof PennylaneError && pannePassagere(e.status)))
        await tx
          .update(schema.integrationConnections)
          .set({ status: "error", lastError: error })
          .where(connexionInchangee(c));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "pennylane.test",
        entityType: "integration",
        after: { ok: false, error },
      });
    });
    return { ok: false, error, companyName: null };
  }
}

/**
 * Déconnexion : efface le jeton ET tout ce qui a été lu dans Pennylane, dans une seule transaction.
 * Sont effacées les pièces de cet établissement, ainsi que celles des autres établissements de l'organisation qui n'ont
 * plus de jeton (restes d'une ancienne connexion), parmi ceux auxquels la personne a accès. Les réglages affichés (société, 4 derniers caractères du jeton,
 * résultat de la dernière lecture) sont effacés aussi. Rien n'est jamais supprimé dans Pennylane.
 * La table pennylane_records est la seule à contenir des données issues de Pennylane (aucune table de rapprochement :
 * la comparaison avec les factures d'ALTAIR est recalculée à chaque affichage), à une exception : les factures de réparation
 * rattachées depuis Pennylane (maintenance_invoices, source « pennylane ») sont effacées avec elles (clé étrangère en cascade).
 */
export async function disconnectPennylane(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<{ recordsDeleted: number; historyDeleted: number }> {
  assertPermission(ctx, "connect.manage");
  const c = await connection(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    if (c)
      await tx
        .update(schema.integrationConnections)
        .set({
          status: "disabled",
          secretEnc: null,
          lastError: null,
          lastSyncAt: null,
          autoSync: false,
          nextSyncAt: null,
          consecutiveFailures: 0,
          publicConfig: { companyId: null, companyName: null, tokenHint: null } satisfies PennylaneConfig,
        })
        .where(
          and(
            eq(schema.integrationConnections.id, c.id),
            eq(schema.integrationConnections.organizationId, ctx.organizationId),
          ),
        );
    const assets = await biensRattaches(tx, ctx.organizationId, establishmentId);
    const travail: TravailPennylane = await travailSurPieces(tx, ctx.organizationId, establishmentId);
    const mine = await tx
      .delete(schema.pennylaneRecords)
      .where(
        and(
          eq(schema.pennylaneRecords.organizationId, ctx.organizationId),
          eq(schema.pennylaneRecords.establishmentId, establishmentId),
        ),
      )
      .returning({ id: schema.pennylaneRecords.id });
    // Restes des autres établissements : seulement ceux que la personne a le droit de voir (jamais hors de son périmètre).
    const scope =
      ctx.establishmentIds === null
        ? undefined
        : ctx.establishmentIds.length
          ? inArray(schema.pennylaneRecords.establishmentId, ctx.establishmentIds)
          : sql`false`;
    const orphans = await tx
      .delete(schema.pennylaneRecords)
      .where(
        and(
          eq(schema.pennylaneRecords.organizationId, ctx.organizationId),
          scope,
          sql`NOT EXISTS (
      SELECT 1 FROM ${schema.integrationConnections} ic WHERE ic.organization_id = ${ctx.organizationId} AND ic.provider = ${PENNYLANE_PROVIDER}
        AND ic.establishment_id = ${schema.pennylaneRecords.establishmentId} AND ic.secret_enc IS NOT NULL)`,
        ),
      )
      .returning({ id: schema.pennylaneRecords.id });
    const recordsDeleted = mine.length + orphans.length;
    // Historique des lectures (compteurs et messages d'erreur) de cet établissement : effacé aussi.
    const runs = await tx
      .delete(schema.integrationSyncRuns)
      .where(
        and(
          eq(schema.integrationSyncRuns.organizationId, ctx.organizationId),
          eq(schema.integrationSyncRuns.provider, PENNYLANE_PROVIDER),
          eq(schema.integrationSyncRuns.establishmentId, establishmentId),
        ),
      )
      .returning({ id: schema.integrationSyncRuns.id });
    // Plus aucun Pennylane relié dans l'organisation : les correspondances de catégories (libellés Pennylane) partent aussi.
    const [still] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.integrationConnections)
      .where(
        and(
          eq(schema.integrationConnections.organizationId, ctx.organizationId),
          eq(schema.integrationConnections.provider, PENNYLANE_PROVIDER),
          sql`${schema.integrationConnections.secretEnc} IS NOT NULL`,
        ),
      );
    // Leur liste reste au journal : la même société reliée de nouveau les retrouve (C07-280).
    const M = schema.pennylaneCategoryMappings,
      S = schema.pennylaneCategorySpreads;
    if (!still?.n) {
      const postes = await tx
        .delete(M)
        .where(eq(M.organizationId, ctx.organizationId))
        .returning({ categoryKey: M.categoryKey, label: M.label, target: M.target, updatedBy: M.updatedBy });
      const etalements = await tx
        .delete(S)
        .where(eq(S.organizationId, ctx.organizationId))
        .returning({ categoryKey: S.categoryKey, label: S.label, months: S.months, updatedBy: S.updatedBy });
      if (postes.length) travail.postes = postes;
      if (etalements.length) travail.etalements = etalements;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.disconnect",
      entityType: "integration",
      entityId: c?.id ?? null,
      after: {
        ...({
          establishmentId,
          companyId: (c?.publicConfig as Partial<PennylaneConfig> | null)?.companyId ?? null,
          ...(assets.length ? { assets } : {}),
        } satisfies TraceDeconnexion),
        tokenErased: !!c?.secretEnc,
        recordsDeleted,
        fromThisEstablishment: mine.length,
        leftovers: orphans.length,
        historyDeleted: runs.length,
        mappingsDeleted: travail.postes?.length ?? 0,
        spreadsDeleted: (travail.etalements ?? []).map(({ categoryKey, months }) => ({ categoryKey, months })),
        ...(Object.keys(travail).length ? { travail } : {}),
      },
    });
    if (c?.secretEnc) await reclasserAvisPaiement(tx, ctx.organizationId, establishmentId);
    if (c?.secretEnc) await noticeDisconnected(tx, ctx, "pennylane", establishmentId);
    return { recordsDeleted, historyDeleted: runs.length };
  });
}
