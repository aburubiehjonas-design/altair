/**
 * Températures relevées pendant la réception d'une commande (v0.250, demande du porteur 07/12/2026) : versées au registre
 * HACCP des contrôles à réception, rattachées à la commande, sans seconde saisie. Seules les lignes avec une température
 * relevée y entrent. Une température au-dessus du seuil : contrôle « accepté avec réserves » et action corrective notée.
 */
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import type { ReceptionCategory } from "@/lib/haccp/rules";
import { createReceptionControl, receptionLineCheck } from "@/lib/services/haccp/haccp";

export type ReceptionTemperature = {
  lineId: string;
  category: ReceptionCategory;
  temperature: string;
  dlc?: string | null;
  lotNumber?: string | null;
};
export const TEMPERATURE_ACTION =
  "Température au-dessus du seuil à la livraison : produit signalé au fournisseur et mis à part avant décision.";

export async function recordReceptionTemperatures(
  ctx: AccessContext,
  orderId: string,
  temps: ReceptionTemperature[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  if (!temps.length || !hasPermission(ctx, "haccp.record")) return null;
  const O = schema.purchaseOrders,
    L = schema.purchaseOrderLines,
    I = schema.purchaseItems;
  const [o] = await dbx
    .select()
    .from(O)
    .where(and(eq(O.id, orderId), eq(O.organizationId, ctx.organizationId)));
  if (!o) return null;
  const lines = await dbx
    .select({ id: L.id, itemId: L.itemId, name: I.name })
    .from(L)
    .innerJoin(I, eq(I.id, L.itemId))
    .where(eq(L.orderId, orderId));
  const byId = new Map(lines.map((l) => [l.id, l]));
  const rows = temps
    .filter((t) => byId.has(t.lineId))
    .map((t) => ({
      itemId: byId.get(t.lineId)!.itemId,
      label: byId.get(t.lineId)!.name,
      category: t.category,
      temperature: t.temperature,
      dlc: t.dlc || null,
      lotNumber: t.lotNumber || null,
      packagingOk: true,
      labelOk: true,
    }));
  if (!rows.length) return null;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
  const conform = rows.every(
    (r) => receptionLineCheck({ ...r, temperature: r.temperature.replace(",", ".") }, day).conform,
  );
  return createReceptionControl(
    ctx,
    {
      establishmentId: o.establishmentId,
      supplierId: o.supplierId,
      purchaseOrderId: o.id,
      deliveryNote: o.deliveryNoteNumber,
      decision: conform ? "accepte" : "accepte_reserve",
      correctiveAction: conform ? null : TEMPERATURE_ACTION,
      comment: "Relevé pendant la réception de la commande.",
      lines: rows,
    },
    now,
    dbx,
  );
}
