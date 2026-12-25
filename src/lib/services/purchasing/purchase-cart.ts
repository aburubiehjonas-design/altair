import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";

/**
 * Panier partagé par établissement (lot 2 Achats, A-16) : la tablette et le téléphone voient le même panier.
 * Version = updated_at (ms) : un appareil qui envoie une version dépassée reçoit le panier le plus récent au lieu d'écraser.
 */
/** `pack` : unité et colis au moment de l'ajout (`packKey`) ; absent des paniers d'avant le tour 57. */
export type SharedCartLine = { itemId: string; supplierId: string; amount: string; pack?: string };
export interface SharedCart {
  lines: SharedCartLine[];
  version: number;
  updatedBy: string | null;
}

const lineSchema = z.object({
  itemId: z.string().uuid(),
  supplierId: z.string().uuid(),
  amount: z.string().regex(/^\d{1,7}(\.\d{1,4})?$/, "Quantité illisible (ex. 2,5)."),
  pack: z.string().max(80).optional(),
});
export const sharedCartSchema = z.object({
  establishmentId: z.string().uuid(),
  lines: z.array(lineSchema).max(1000, "Panier trop long"),
  /** Version vue par l'appareil (0 = jamais synchronisé). */
  baseVersion: z.number().int().nonnegative(),
  /** Panier gardé hors ligne : il passe même si un autre appareil a écrit entre-temps (on garde le plus récent geste). */
  force: z.boolean().optional(),
});

const empty: SharedCart = { lines: [], version: 0, updatedBy: null };

export async function getSharedCart(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<SharedCart> {
  assertPermission(ctx, "purchases.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const C = schema.purchaseCarts,
    U = schema.users;
  const [row] = await dbx
    .select({ lines: C.lines, updatedAt: C.updatedAt, by: U.displayName })
    .from(C)
    .leftJoin(U, eq(U.id, C.updatedBy))
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId)))
    .limit(1);
  return row ? { lines: row.lines, version: row.updatedAt.getTime(), updatedBy: row.by ?? null } : empty;
}

/** Enregistre le panier ; renvoie { saved: false, cart } si un autre appareil l'a changé depuis baseVersion. */
export async function saveSharedCart(
  ctx: AccessContext,
  input: z.input<typeof sharedCartSchema>,
  dbx: DB = defaultDb,
): Promise<{ saved: boolean; cart: SharedCart }> {
  assertPermission(ctx, "purchases.manage");
  const data = sharedCartSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const seen = new Set<string>();
  const lines = data.lines.filter((l) => (seen.has(l.itemId) ? false : (seen.add(l.itemId), true)));
  return dbx.transaction(async (tx) => {
    const C = schema.purchaseCarts;
    // Tout premier panier ouvert sur deux appareils : sans ligne à verrouiller, le deuxième tombait en erreur (C03-192).
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`purchase-cart:${data.establishmentId}`}))`);
    const [cur] = await tx
      .select()
      .from(C)
      .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, data.establishmentId)))
      .for("update")
      .limit(1);
    if (cur && !data.force && cur.updatedAt.getTime() !== data.baseVersion)
      return { saved: false, cart: await getSharedCart(ctx, data.establishmentId, tx) };
    const now = new Date(Math.max(Date.now(), (cur?.updatedAt.getTime() ?? 0) + 1));
    if (cur) await tx.update(C).set({ lines, updatedBy: ctx.userId, updatedAt: now }).where(eq(C.id, cur.id));
    else
      await tx.insert(C).values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        lines,
        updatedBy: ctx.userId,
        updatedAt: now,
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_cart.save",
      entityType: "establishment",
      entityId: data.establishmentId,
      before: { lines: cur?.lines.length ?? 0 },
      after: { lines: lines.length },
    });
    return { saved: true, cart: { lines, version: now.getTime(), updatedBy: null } };
  });
}

/**
 * Panier validé (tour 98) : ses lignes quittent le panier partagé dans la même transaction que les bons. Avant, c'est
 * l'appareil qui le vidait une seconde plus tard : appli fermée juste après « Valider », les produits déjà commandés
 * revenaient sur la tablette et pouvaient partir deux fois. Les lignes ajoutées ailleurs entre-temps restent.
 */
export async function removeOrderedLines(
  tx: DB | Parameters<Parameters<DB["transaction"]>[0]>[0],
  ctx: AccessContext,
  establishmentId: string,
  ordered: readonly { itemId: string; supplierId: string }[],
): Promise<void> {
  assertPermission(ctx, "purchases.manage");
  const C = schema.purchaseCarts;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`purchase-cart:${establishmentId}`}))`);
  const [cur] = await tx
    .select()
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId)))
    .for("update")
    .limit(1);
  if (!cur) return;
  const gone = new Set(ordered.map((l) => `${l.itemId}:${l.supplierId}`));
  const lines = cur.lines.filter((l) => !gone.has(`${l.itemId}:${l.supplierId}`));
  if (lines.length === cur.lines.length) return;
  await tx
    .update(C)
    .set({ lines, updatedBy: ctx.userId, updatedAt: new Date(Math.max(Date.now(), cur.updatedAt.getTime() + 1)) })
    .where(eq(C.id, cur.id));
}
