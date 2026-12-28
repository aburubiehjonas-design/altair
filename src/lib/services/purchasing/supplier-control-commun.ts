/** Contrôle fournisseur : lignes et prix attendus d'une commande, partagés par le bon et la facture. */
import { groupBy } from "@/lib/cache/memo";
import { and, eq, inArray, sql, isNull } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { type ExpectedLine, type MatchOptions } from "@/lib/finance";
import { resolveItemContent } from "@/lib/finance/stock";
import { purchaseControlForUnchecked } from "@/lib/services/purchasing/purchase-settings";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  type UnitChange,
  unitsBeforeChangeUnchecked,
  closedLineUnit,
} from "@/lib/services/purchasing/purchases-commun";
import { settleNotifications } from "@/lib/services/core/notification-center";
import { DomainError } from "@/lib/errors";

export class SupplierControlError extends DomainError {}
/** Photo du bon prise de travers : `turn` = degrés à tourner, dans le sens des aiguilles, avant de la relire. */
export class PhotoTurnedError extends SupplierControlError {
  constructor(
    message: string,
    readonly turn: 90 | 180 | 270,
  ) {
    super(message);
  }
}
/** Une facture Pennylane est cherchée de 7 jours avant à 45 jours après la livraison. */
export const INVOICE_WINDOW = { before: 7, after: 45 } as const;

export type Order = typeof schema.purchaseOrders.$inferSelect;
export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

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

/**
 * Lignes attendues d'une commande. `basis` « commande » : quantités et prix commandés (bon de livraison) ; « facture » :
 * quantités reçues si la commande est reçue, prix commandés (facture). Libellés déjà vus sur les factures du produit et
 * références fournisseur servent d'alias. Sans contrôle de droits.
 */
export async function expectedLines(
  ctx: AccessContext,
  o: Order,
  basis: "commande" | "facture",
  dbx: DB,
  pre?: ExpectedPrefetch,
): Promise<ExpectedLine[] & { opts: MatchOptions }> {
  const data = pre ?? (await prefetchExpected(ctx, [o], dbx));
  return Object.assign(buildExpected(o, basis, data), {
    opts: { priceTolerancePct: data.priceTolerance.get(o.establishmentId) ?? null },
  });
}

type OrderLine = typeof schema.purchaseOrderLines.$inferSelect;
/** Ligne de commande et ce que l'article en dit : seulement les colonnes utiles au rapprochement. */
export interface ExpectedSource {
  /** Commande close avant que le produit passe au litre : unité et contenance de ce jour-là (CMD-333). */
  past?: UnitChange;
  line: Pick<
    OrderLine,
    "id" | "orderId" | "itemId" | "packSize" | "quantity" | "unitPriceHt" | "receivedQuantity" | "receivedUnitPriceHt"
  >;
  name: string;
  unit: string;
  barcode: string | null;
  supplierRef: string | null;
  defaultSupplierId: string | null;
  packSize: string | null;
  netQuantity: string | null;
  netUnit: string | null;
}
const offerKey = (supplierId: string, itemId: string) => `${supplierId}|${itemId}`;
export const noExpected = (): ExpectedPrefetch => ({
  lines: new Map(),
  aliases: new Map(),
  offers: new Map(),
  priceTolerance: new Map(),
});

/**
 * Test de charge 20 restaurants (v0.468) : lignes, alias et références de plusieurs commandes lus en 3 requêtes au lieu
 * de 3 par commande (À payer, Factures, Contrôle des commandes lisaient jusqu'à 1 200 requêtes par page).
 */
export interface ExpectedPrefetch {
  /** Lignes rangées par commande, dans l'ordre du bon. */
  lines: Map<string, ExpectedSource[]>;
  /** Libellés déjà vus sur les factures, rangés par article. */
  aliases: Map<string, { label: string }[]>;
  /** Références fournisseur, rangées par fournisseur et article (`offerKey`). */
  offers: Map<string, { ref: string | null; label: string | null }[]>;
  /** Tolérance d'écart de prix par établissement (audit Achats du 20/12/2026, lot 2) ; null = 0 %. */
  priceTolerance: Map<string, string | null>;
}

export async function prefetchExpected(
  ctx: AccessContext,
  orders: readonly Order[],
  dbx: DB,
): Promise<ExpectedPrefetch> {
  if (!orders.length) return noExpected();
  const L = schema.purchaseOrderLines,
    I = schema.purchaseItems;
  const lines = await dbx
    .select({
      line: {
        id: L.id,
        orderId: L.orderId,
        itemId: L.itemId,
        packSize: L.packSize,
        quantity: L.quantity,
        unitPriceHt: L.unitPriceHt,
        receivedQuantity: L.receivedQuantity,
        receivedUnitPriceHt: L.receivedUnitPriceHt,
        createdAt: L.createdAt,
      },
      name: I.name,
      unit: I.unit,
      barcode: I.barcode,
      // La référence de la fiche ne vaut que pour le fournisseur qu'elle désigne : chez un autre, elle peut être celle d'un autre article (CMD-343).
      supplierRef: I.supplierRef,
      defaultSupplierId: I.defaultSupplierId,
      packSize: I.packSize,
      netQuantity: I.netQuantity,
      netUnit: I.netUnit,
    })
    .from(L)
    .innerJoin(I, eq(I.id, L.itemId))
    .where(
      and(
        inArray(
          L.orderId,
          orders.map((o) => o.id),
        ),
        eq(L.organizationId, ctx.organizationId),
      ),
    )
    .orderBy(L.orderId, L.position);
  const ids = [...new Set(lines.map((l) => l.line.itemId))];
  const changes = await unitsBeforeChangeUnchecked(ctx.organizationId, ids, dbx);
  const orderOf = new Map(orders.map((o) => [o.id, o]));
  const dated = lines.map((l): ExpectedSource => {
    const change = changes.get(l.line.itemId),
      o = orderOf.get(l.line.orderId)!;
    // Une commande encore ouverte a été convertie avec le produit.
    return change && o.status === "received" && closedLineUnit(o, l.line, l.unit, change) === change.unit
      ? { ...l, past: change }
      : l;
  });
  const sups = [...new Set(orders.map((o) => o.supplierId))];
  const [aliases, offers] = ids.length
    ? await Promise.all([
        dbx
          .select({ itemId: schema.purchaseInvoiceLines.itemId, label: schema.purchaseInvoiceLines.label })
          .from(schema.purchaseInvoiceLines)
          .where(
            and(
              eq(schema.purchaseInvoiceLines.organizationId, ctx.organizationId),
              inArray(schema.purchaseInvoiceLines.itemId, ids),
            ),
          )
          // Les libellés les plus courants d'abord : le plafond gardait des lignes au hasard, et le rapprochement changeait (C12-113).
          .groupBy(schema.purchaseInvoiceLines.itemId, schema.purchaseInvoiceLines.label)
          .orderBy(sql`count(*) DESC`, schema.purchaseInvoiceLines.itemId, schema.purchaseInvoiceLines.label)
          .limit(Math.max(500, ids.length * 20)),
        dbx
          .select({
            itemId: schema.supplierOffers.itemId,
            supplierId: schema.supplierOffers.supplierId,
            ref: schema.supplierOffers.supplierRef,
            label: schema.supplierOffers.label,
          })
          .from(schema.supplierOffers)
          .where(
            and(
              eq(schema.supplierOffers.organizationId, ctx.organizationId),
              inArray(schema.supplierOffers.supplierId, sups),
              inArray(schema.supplierOffers.itemId, ids),
              isNull(schema.supplierOffers.archivedAt),
            ),
          ),
      ])
    : [[], []];
  const estIds = [...new Set(orders.map((o) => o.establishmentId))];
  const control = await purchaseControlForUnchecked(ctx, estIds, dbx);
  const priceTolerance = new Map(estIds.map((id) => [id, control.get(id)?.priceTolerancePct ?? null]));
  return {
    lines: groupBy(dated, (l) => l.line.orderId),
    aliases: groupBy(aliases, (a) => a.itemId ?? ""),
    offers: groupBy(offers, (x) => offerKey(x.supplierId, x.itemId)),
    priceTolerance,
  };
}

export function buildExpected(o: Order, basis: "commande" | "facture", data: ExpectedPrefetch): ExpectedLine[] {
  const own = data.lines.get(o.id) ?? [];
  const received = basis === "facture" && o.status === "received";
  return own.map(
    ({ line: l, name, unit, barcode, supplierRef, defaultSupplierId, packSize, netQuantity, netUnit, past }) => {
      const sheetRef = !defaultSupplierId || defaultSupplierId === o.supplierId ? supplierRef : null;
      const offers = data.offers.get(offerKey(o.supplierId, l.itemId)) ?? [];
      return {
        lineId: l.id,
        itemId: l.itemId,
        name,
        unit: past?.unit ?? unit,
        // « 3 fûts » reçus, facturés « 3 fûts » ou « 90 L » : la même livraison.
        content: past ? { quantity: past.factor, unit } : resolveItemContent({ name, unit, netQuantity, netUnit }),
        aliases: [
          ...(data.aliases.get(l.itemId) ?? []).map((a) => a.label),
          ...offers.filter((x) => x.label).map((x) => x.label!),
        ],
        references: [barcode, sheetRef, ...offers.map((x) => x.ref)].filter((x): x is string => !!x),
        packSize: past ? l.packSize : (l.packSize ?? packSize),
        quantity: received ? (l.receivedQuantity ?? "0") : l.quantity,
        unitPriceHt: l.unitPriceHt,
      };
    },
  );
}

/** Alertes d'écart encore non lues d'une commande : réglées, leur texte ne vaut plus. */
export const settleGapAlerts = (ctx: AccessContext, orderId: string, dbx: Parameters<typeof settleNotifications>[0]) =>
  settleNotifications(dbx, ctx.organizationId, {
    kinds: ["ecart_fournisseur"],
    href: `/achats/commandes/${orderId}`,
  });
