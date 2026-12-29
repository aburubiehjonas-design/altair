import { pasTropGrand, tropGrand } from "@/lib/format/nombre-trop-grand";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { type DeliveryFeeMode } from "@/lib/finance";
import { requireEstablishment } from "@/lib/services/core/scope";
import { COST_CENTERS } from "@/lib/purchasing/cost-centers";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class OrderError extends DomainError {}
/** La commande dépasse le budget de la semaine de son poste et la personne n'a pas le droit de valider (v0.401). */
export class ApprovalRequiredError extends OrderError {}
export const costCenterField = z.enum(COST_CENTERS, { message: "Poste inconnu : cuisine, bar, salle ou entretien." });
/** Refus d'envoyer un produit archivé : dit lesquels et quoi faire (C03-306). */
export const archivedItemsText = (names: readonly string[]) =>
  names.length === 1
    ? `« ${names[0]} » est archivé et ne peut plus être commandé : ouvrez la commande et enregistrez-la sans lui, ou réactivez-le sur sa fiche produit.`
    : `${names.length} produits archivés ne peuvent plus être commandés (${names.slice(0, 5).join(", ")}${names.length > 5 ? "…" : ""}) : ouvrez la commande et enregistrez-la sans eux, ou réactivez-les sur leur fiche produit.`;
export type OrderStatus = "draft" | "sent" | "confirmed" | "received" | "cancelled";
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  draft: "Brouillon",
  sent: "Envoyée",
  confirmed: "Confirmée",
  received: "Reçue",
  cancelled: "Annulée",
};

export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
export const num = (label: string, scale: number) =>
  z
    .string()
    .trim()
    .transform((v) => typedNumber(v))
    .refine(pasTropGrand, tropGrand(label))
    .refine((v) => new RegExp(`^\\d{1,13}(\\.\\d{1,${scale}})?$`).test(v), `${label} invalide`);

type Supplier = typeof schema.suppliers.$inferSelect;
export const feeRule = (s: Supplier) => ({
  mode: s.deliveryFeeMode as DeliveryFeeMode,
  fixed: s.deliveryFeeFixed,
  percent: s.deliveryFeePercent,
  tiers: s.deliveryFeeTiers,
});

export async function loadOrder(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) return null;
  const [o] = await dbx
    .select()
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.id, id), eq(schema.purchaseOrders.organizationId, ctx.organizationId)));
  if (!o) return null;
  await requireEstablishment(ctx, o.establishmentId, dbx);
  return o;
}
export async function mustLoad(ctx: AccessContext, id: string, dbx: DB, allowed: OrderStatus[]) {
  const o = await loadOrder(ctx, id, dbx);
  if (!o) throw new OrderError("Bon de commande introuvable.", { code: "introuvable" });
  if (!allowed.includes(o.status as OrderStatus))
    throw new OrderError(
      `Action impossible : commande ${ORDER_STATUS_LABELS[o.status as OrderStatus].toLowerCase()}.${
        // Deux personnes sur la même livraison : la seconde doit savoir que rien n'est compté deux fois, et quoi faire.
        o.status === "received"
          ? " La réception a déjà été enregistrée, sans doute depuis un autre appareil. Rechargez la page pour voir les quantités retenues."
          : ""
      }`,
    );
  return o;
}

/**
 * Verrouille la commande dans la transaction et revérifie son statut : le contrôle fait par mustLoad
 * avant la transaction peut être périmé (double clic, deux onglets). Sans ce verrou, un deuxième envoi
 * renumérotait la commande, ou un brouillon remplaçait les lignes d'une commande déjà envoyée.
 */
export async function lockOrder(tx: Tx, ctx: AccessContext, id: string, allowed: OrderStatus[]) {
  const [row] = await tx
    .select({ status: schema.purchaseOrders.status })
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.id, id), eq(schema.purchaseOrders.organizationId, ctx.organizationId)))
    .for("update");
  if (!row) throw new OrderError("Bon de commande introuvable.", { code: "introuvable" });
  if (!allowed.includes(row.status as OrderStatus)) {
    throw new OrderError(
      `La commande vient d'être modifiée (${ORDER_STATUS_LABELS[row.status as OrderStatus].toLowerCase()}) : rechargez la page.`,
    );
  }
  return row.status as OrderStatus;
}

export type Order = typeof schema.purchaseOrders.$inferSelect;

/**
 * Jour de livraison convenu au départ : le premier, même si le fournisseur l'a repoussé après l'envoi (CMD-326). La requête
 * lit `purchase_orders`.
 */
export const agreedDeliveryDate = sql<string>`coalesce((select l.before ->> 'expectedDate' from audit_log l
  where l.organization_id = purchase_orders.organization_id and l.entity_type = 'purchase_order'
  and l.entity_id = purchase_orders.id::text and l.action = 'purchase_order.reschedule'
  order by l.created_at limit 1), purchase_orders.expected_date::text)`;
