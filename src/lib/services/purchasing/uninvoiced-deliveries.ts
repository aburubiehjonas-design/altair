/**
 * Livraisons reçues sans facture (C19-217). Le résultat estimé ne compte que des factures et des charges : une livraison dont la
 * facture n'est nulle part manque dans le coût, et le bénéfice paraît trop beau. Elle est signalée, jamais ajoutée : sa facture
 * peut arriver plus tard, seule ou dans un relevé mensuel, et serait alors comptée deux fois.
 */
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { db, schema, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { Money, addDays, type Period } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { sameSupplier } from "@/lib/pennylane/categories";

export interface UninvoicedDelivery {
  orderId: string;
  establishmentId: string;
  supplier: string;
  date: string;
  /** Quantités reçues × prix livré, HT, chaque ligne arrondie au centime. */
  amountHt: string;
}

/** Livraisons de la période sans facture ALTAIR liée. Interne : l'appelant a vérifié « finance.view » et les établissements. */
export async function deliveriesWithoutInvoiceUnchecked(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB,
): Promise<readonly UninvoicedDelivery[]> {
  if (!establishmentIds.length) return [];
  const org = ctx.organizationId,
    read = () => deliveriesUncached(org, establishmentIds, period, dbx);
  if (dbx !== db) return read();
  return KEPT.lire(
    `${org}|${[...establishmentIds].sort().join()}|${period.from}|${period.to}`,
    () =>
      empreinteDe(dbx, [
        // Commandes reçues dans la période ; leurs lignes ne peuvent plus changer (altair_order_lines_frozen).
        { suivie: "purchase_orders", org, scopes: establishmentIds, jours: period, recues: true },
        { suivie: "purchase_invoices", org },
        { suivie: "suppliers", org },
      ]),
    read,
  );
}
/** Relues seulement quand un achat a changé (vitesse, tour 29). */
const KEPT = new LectureGardee<readonly UninvoicedDelivery[]>((v) => v.length, 20_000);

async function deliveriesUncached(org: string, establishmentIds: string[], period: Period, dbx: DB) {
  const O = schema.purchaseOrders,
    L = schema.purchaseOrderLines,
    S = schema.suppliers;
  const rows = await dbx
    .select({
      orderId: O.id,
      establishmentId: O.establishmentId,
      supplier: S.name,
      date: sql<string>`${O.receivedDate}::text`,
      amountHt: sql<string>`sum(round(${L.receivedQuantity} * coalesce(${L.receivedUnitPriceHt}, ${L.unitPriceHt}), 2))::text`,
    })
    .from(L)
    .innerJoin(O, eq(O.id, L.orderId))
    .innerJoin(S, eq(S.id, O.supplierId))
    .where(
      and(
        eq(O.organizationId, org),
        inArray(O.establishmentId, establishmentIds),
        eq(O.status, "received"),
        gte(O.receivedDate, period.from),
        lte(O.receivedDate, period.to),
        sql`${L.receivedQuantity} > 0`,
        sql`NOT EXISTS (SELECT 1 FROM purchase_invoices f WHERE f.purchase_order_id = ${O.id}
          AND f.cancelled_at IS NULL AND f.kind = 'invoice')`,
      ),
    )
    .groupBy(O.id, O.establishmentId, S.name, O.receivedDate);
  return rows.filter((r) => r.amountHt !== null && !Money.of(r.amountHt).isZero());
}

/** Facture qui pourrait couvrir une livraison : même fournisseur, un peu avant ou dans les semaines qui suivent. */
const BEFORE = 5,
  AFTER = 35;

/**
 * Avertissement du résultat estimé. Prudent : la moindre facture proche du même fournisseur (ALTAIR ou Pennylane, relevé
 * mensuel compris) écarte la livraison, comme une charge d'achats saisie à la main sur ce jour.
 */
export function uninvoicedWarning(
  deliveries: readonly UninvoicedDelivery[],
  invoices: readonly { establishmentId: string; date: string; supplier: string | null }[],
  charges: readonly { establishmentId: string | null; category: string; periodStart: string; periodEnd: string }[],
): string | null {
  const alone = deliveries.filter(
    (d) =>
      !invoices.some(
        (i) =>
          i.establishmentId === d.establishmentId &&
          i.date >= addDays(d.date, -BEFORE) &&
          i.date <= addDays(d.date, AFTER) &&
          sameSupplier(i.supplier, d.supplier),
      ) &&
      !charges.some(
        (c) =>
          (c.category === "food" || c.category === "beverage") &&
          (!c.establishmentId || c.establishmentId === d.establishmentId) &&
          c.periodStart <= d.date &&
          c.periodEnd >= d.date,
      ),
  );
  if (!alone.length) return null;
  const total = Money.sum(alone.map((d) => Money.of(d.amountHt)));
  const names = [...new Set(alone.map((d) => d.supplier))].sort((a, b) => a.localeCompare(b, "fr"));
  const list = names.slice(0, 3).join(", ") + (names.length > 3 ? ` et ${pluriel(names.length - 3, "autre")}` : "");
  return `${pluriel(alone.length, "livraison reçue", "livraisons reçues")} sans facture (${total.round().toFixed().replace(".", ",")} € HT : ${list}) : ${alone.length > 1 ? "elles ne sont pas comptées" : "elle n'est pas comptée"} dans les charges, le résultat est donc surestimé. Enregistrez la facture dans Achats, ou attendez qu'elle arrive de Pennylane.`;
}

/**
 * Retrouve cet avertissement parmi ceux d'un chiffre (C19-218) : les pages l'affichent en clair, il restait sinon dans le détail
 * replié « D'où vient ce chiffre ? ».
 */
export const findUninvoicedWarning = (warnings: readonly string[]): string | null =>
  warnings.find((w) => /^\d+\s?livraisons? reçues? sans facture \(/.test(w)) ?? null;
