import { eq, sql, and, or, inArray, desc, isNull, isNotNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type PendingPriceLine } from "@/lib/db/schema/achats";
import { withoutTenant } from "@/lib/db/tenant";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import { applyPriceList, previewPriceList } from "@/lib/services/purchasing/price-import";
import { todayParis } from "@/lib/web/scope";
import { autoDecision } from "@/lib/purchasing/price-list-inbox";
import { sansFichiers } from "@/lib/db/sans-fichiers";
import { PriceListInboxError, pendingLine, keptPending } from "@/lib/services/purchasing/price-list-inbox-commun";
import { readPriceList } from "@/lib/services/purchasing/price-list-inbox-traitement";

/* ───────────── Écran du restaurant ───────────── */

/** Mercuriales à vérifier montrées en plus des dernières reçues. */
const MAX_WAITING_SHOWN = 200;

/**
 * Les dernières mercuriales reçues, et toutes celles qui attendent encore une décision (C16-305) : au-delà de `limit`, une
 * mercuriale à vérifier disparaissait de la page, et l'alerte qui l'annonçait menait à une liste sans elle.
 */
export async function receivedPriceLists(ctx: AccessContext, limit = 30, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  const R = schema.priceListMailResults,
    M = schema.priceListMails;
  const mine = eq(R.organizationId, ctx.organizationId);
  const rows = await withoutTenant(() =>
    // Sans isolation pour l'en-tête de l'e-mail (table de la plateforme) ; les résultats restent filtrés sur ce compte.
    dbx
      .select({
        r: R,
        fromAddress: M.fromAddress,
        subject: M.subject,
        receivedAt: M.receivedAt,
        fileName: M.fileName,
        hasFile: sql<boolean>`${M.content} IS NOT NULL`,
        mailStatus: M.status,
        mailError: M.error,
        supplierName: schema.suppliers.name,
      })
      .from(R)
      .innerJoin(M, eq(M.id, R.mailId))
      .leftJoin(schema.suppliers, eq(schema.suppliers.id, R.supplierId))
      .where(
        and(
          mine,
          or(
            inArray(
              R.id,
              dbx
                .select({ id: R.id })
                .from(R)
                .innerJoin(M, eq(M.id, R.mailId))
                .where(mine)
                .orderBy(desc(M.receivedAt), desc(R.id))
                .limit(limit),
            ),
            and(eq(R.status, "a_verifier"), isNull(R.reviewedAt)),
            // Fournisseur à choisir : possible tant que la pièce est gardée.
            and(eq(R.status, "fournisseur_inconnu"), isNull(R.reviewedAt), isNotNull(M.content)),
          ),
        ),
      )
      .orderBy(desc(M.receivedAt), desc(R.id))
      .limit(limit + MAX_WAITING_SHOWN),
  );
  return rows.map(({ r, ...mail }) => ({ ...r, ...mail }));
}

/** Pièce jointe d'une mercuriale reçue par ce compte (téléchargement). */
export async function receivedPriceListFile(ctx: AccessContext, resultId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.view");
  const R = schema.priceListMailResults,
    M = schema.priceListMails;
  const [row] = await withoutTenant(() =>
    dbx
      .select({ fileName: M.fileName, mime: M.mime, content: M.content })
      .from(R)
      .innerJoin(M, eq(M.id, R.mailId))
      .where(and(eq(R.id, resultId), eq(R.organizationId, ctx.organizationId)))
      .limit(1),
  );
  return row?.content
    ? {
        fileName: row.fileName ?? "mercuriale",
        mime: row.mime ?? "application/octet-stream",
        content: new Uint8Array(row.content),
      }
    : null;
}

async function loadResult(ctx: AccessContext, resultId: string, dbx: DB) {
  const [r] = await dbx
    .select()
    .from(schema.priceListMailResults)
    .where(
      and(
        eq(schema.priceListMailResults.id, resultId),
        eq(schema.priceListMailResults.organizationId, ctx.organizationId),
      ),
    );
  if (!r) throw new PriceListInboxError("Mercuriale introuvable.");
  return r;
}

/**
 * Applique des lignes restées à vérifier (produit reconnu et prix lu), cochées par la personne. Les autres lignes restent.
 * Quand plus rien n'est à vérifier, la mercuriale passe « appliquée ».
 */
export async function applyPendingPriceLines(
  ctx: AccessContext,
  resultId: string,
  lines: number[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  const r = await loadResult(ctx, resultId, dbx);
  if (!r.supplierId)
    throw new PriceListInboxError("Fournisseur inconnu : importez cette mercuriale depuis la fiche du fournisseur.");
  const pick = new Set(lines);
  // Prix datés du jour de réception, pas du jour de la vérification : une mercuriale vérifiée en retard ne remplace pas une plus
  // récente (C03-028). En-tête de l'e-mail lu sans isolation (table de la plateforme), à partir du résultat de ce compte.
  const [mail] = await withoutTenant(() =>
    dbx
      .select({ receivedAt: schema.priceListMails.receivedAt })
      .from(schema.priceListMails)
      .where(eq(schema.priceListMails.id, r.mailId)),
  );
  const now = new Date();
  const supplierId = r.supplierId;
  return dbx.transaction(async (tx) => {
    // Liste relue en la tenant (C12-018) : deux personnes qui la vérifient ne remettent pas les lignes de l'autre.
    const [encore] = await tx
      .select()
      .from(schema.priceListMailResults)
      .where(eq(schema.priceListMailResults.id, r.id))
      .for("update");
    const chosen = (encore?.pending ?? []).filter((p) => pick.has(p.line) && p.itemId && p.newPrice);
    if (!encore || !chosen.length) throw new PriceListInboxError("Aucune ligne applicable cochée.");
    const res = await applyPriceList(
      ctx,
      supplierId,
      {
        fileName: "Mercuriale reçue par e-mail (vérifiée)",
        effectiveDate: todayParis(mail && mail.receivedAt < now ? mail.receivedAt : now),
        basis: "unit",
        lines: chosen.map((p) => ({
          itemId: p.itemId!,
          priceHt: p.newPrice!,
          ref: p.ref,
          unit: p.unit,
          vatRate: p.vatRate,
        })),
      },
      tx as unknown as DB,
    );
    const left = encore.pending.filter((p) => !chosen.includes(p));
    await tx
      .update(schema.priceListMailResults)
      .set({
        pending: left,
        // Plus ancien que le prix en cours : gardé dans l'historique, pas « mis à jour », comme à la réception (C03-337).
        applied: encore.applied + res.applied - res.outdated,
        increases: encore.increases + res.increases,
        status: left.length ? "a_verifier" : "appliquee",
        reviewedAt: left.length ? null : new Date(),
      })
      .where(eq(schema.priceListMailResults.id, r.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_list.mail_review",
      entityType: "supplier",
      entityId: r.supplierId,
      after: { resultId: r.id, applied: res.applied, left: left.length },
    });
    return { applied: res.applied - res.outdated, left: left.length, outdated: res.outdated };
  });
}

/**
 * Fournisseur choisi à la main pour une mercuriale non reconnue (C03-201) : le fichier déjà reçu est relu et ses lignes attendent
 * une vérification, comme pour un expéditeur non prouvé. Avant, il fallait le télécharger puis l'importer de nouveau.
 */
export async function assignReceivedPriceList(
  ctx: AccessContext,
  resultId: string,
  supplierId: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.manage");
  const r = await loadResult(ctx, resultId, dbx);
  if (r.status !== "fournisseur_inconnu")
    throw new PriceListInboxError("Le fournisseur de cette mercuriale est déjà connu.");
  const stored = await receivedPriceListFile(ctx, resultId, dbx);
  const file = stored && (await readPriceList(stored));
  if (!file?.rows.length) throw new PriceListInboxError("Aucun prix lisible dans ce fichier.");
  const pending: PendingPriceLine[] = [];
  for (const l of await previewPriceList(ctx, supplierId, file.rows, "unit", dbx)) {
    const variation = l.variation?.toString() ?? null;
    const d = autoDecision({
      status: l.status,
      itemId: l.item?.id ?? null,
      newPrice: l.newPrice,
      variation,
      trusted: false,
    });
    if (d !== "appliquer") pending.push(pendingLine(l, variation, d));
  }
  const kept = keptPending(pending);
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(schema.priceListMailResults)
      .set({ supplierId, pending: kept, status: kept.length ? "a_verifier" : "appliquee" })
      .where(
        and(
          eq(schema.priceListMailResults.id, r.id),
          eq(schema.priceListMailResults.organizationId, ctx.organizationId),
          eq(schema.priceListMailResults.status, "fournisseur_inconnu"),
        ),
      )
      .returning({ id: schema.priceListMailResults.id });
    if (!done.length) throw new PriceListInboxError("Le fournisseur de cette mercuriale est déjà connu.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_list.mail_supplier",
      entityType: "supplier",
      entityId: supplierId,
      after: { resultId: r.id, pending: kept.length },
    });
  });
  return { pending: kept.length };
}

/** Lignes restantes laissées de côté (rien n'est appliqué) : la mercuriale ne s'affiche plus comme à vérifier. */
export async function dismissPendingPriceLines(ctx: AccessContext, resultId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const r = await loadResult(ctx, resultId, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.priceListMailResults)
      .set({ reviewedAt: new Date() })
      .where(eq(schema.priceListMailResults.id, r.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_list.mail_dismiss",
      entityType: "supplier",
      entityId: r.supplierId,
      after: { resultId: r.id, left: r.pending.length },
    });
  });
}

/** Mercuriales reçues sur l'adresse d'un groupe (administration ALTAIR) : expéditeur, état, comptes mis à jour. */
export const groupReceivedPriceLists = (adminUserId: string, groupId: string, dbx: DB = defaultDb) =>
  withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const M = schema.priceListMails,
      I = schema.priceListInboxes;
    const mails = await dbx
      .select({ m: sansFichiers(M) })
      .from(M)
      .innerJoin(I, eq(I.id, M.inboxId))
      .where(eq(I.groupId, groupId))
      .orderBy(desc(M.receivedAt))
      .limit(20);
    const ids = mails.map((x) => x.m.id);
    const results = ids.length
      ? await dbx
          .select({
            mailId: schema.priceListMailResults.mailId,
            status: schema.priceListMailResults.status,
            applied: schema.priceListMailResults.applied,
            reviewedAt: schema.priceListMailResults.reviewedAt,
            org: schema.organizations.name,
          })
          .from(schema.priceListMailResults)
          .innerJoin(schema.organizations, eq(schema.organizations.id, schema.priceListMailResults.organizationId))
          .where(inArray(schema.priceListMailResults.mailId, ids))
      : [];
    return mails.map(({ m }) => ({
      id: m.id,
      fromAddress: m.fromAddress,
      subject: m.subject,
      receivedAt: m.receivedAt,
      fileName: m.fileName,
      status: m.status,
      results: results.filter((r) => r.mailId === m.id),
    }));
  });
