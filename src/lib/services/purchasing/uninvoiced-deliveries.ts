/**
 * Livraisons reçues sans facture (C19-217). Le résultat estimé ne compte que des factures et des charges : une livraison dont la
 * facture n'est nulle part manque dans le coût, et le bénéfice paraît trop beau. Elle est signalée, jamais ajoutée : sa facture
 * peut arriver plus tard, seule ou dans un relevé mensuel, et serait alors comptée deux fois.
 */
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { groupBy } from "@/lib/cache/memo";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { db, schema, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { Money, addDays, type Period } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { unpricedShort } from "@/lib/purchasing/unpriced-note";
import { sameSupplier } from "@/lib/pennylane/categories";

export interface UninvoicedDelivery {
  orderId: string;
  establishmentId: string;
  supplier: string;
  date: string;
  /** Quantités reçues × prix livré, HT, chaque ligne arrondie au centime. */
  amountHt: string;
  /** Lignes reçues au prix encore inconnu, absentes du montant (0 € = prix à confirmer, C03-340). */
  unpriced: number;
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
  // Sans prix à la commande ni à la réception ; même règle que `unpricedLinesSql`. Commandé à un prix, livré à 0 € : offert.
  const unknown = sql`${L.unitPriceHt} = 0 AND coalesce(${L.receivedUnitPriceHt}, 0) = 0`;
  const rows = await dbx
    .select({
      orderId: O.id,
      establishmentId: O.establishmentId,
      supplier: S.name,
      date: sql<string>`${O.receivedDate}::text`,
      amountHt: sql<string>`sum(round(${L.receivedQuantity} * coalesce(${L.receivedUnitPriceHt}, ${L.unitPriceHt}), 2))::text`,
      unpriced: sql<number>`count(*) FILTER (WHERE ${unknown})::int`,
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
  return rows.filter((r) => r.unpriced > 0 || (r.amountHt !== null && !Money.of(r.amountHt).isZero()));
}

/** Facture qui pourrait couvrir une livraison : même fournisseur, un peu avant ou dans les semaines qui suivent. */
const BEFORE = 5,
  AFTER = 35;

interface BilledDay {
  establishmentId: string;
  date: string;
  supplier: string | null;
}
/**
 * Jours de facture par restaurant et fournisseur, cherchés une fois par fournisseur : comparer chaque livraison à chaque facture
 * prenait la moitié du calcul de Mon argent et du Budget (C10-057). Gardés avec la liste de factures, jamais modifiée : Bénéfice
 * la présente une fois par tranche (tour 34).
 */
function billedDays(invoices: readonly BilledDay[]) {
  const kept = BILLED_DAYS.get(invoices);
  if (kept) return kept;
  const billed = groupBy(invoices, (i) => i.establishmentId);
  const daysOf = new Map<string, string[]>();
  const find = (d: UninvoicedDelivery) => {
    const key = `${d.establishmentId}|${d.supplier}`;
    let days = daysOf.get(key);
    if (!days) {
      days = [
        ...new Set(
          (billed.get(d.establishmentId) ?? []).filter((i) => sameSupplier(i.supplier, d.supplier)).map((i) => i.date),
        ),
      ];
      daysOf.set(key, days);
    }
    return days;
  };
  BILLED_DAYS.set(invoices, find);
  return find;
}
const BILLED_DAYS = new WeakMap<readonly BilledDay[], (d: UninvoicedDelivery) => string[]>();

/**
 * Avertissement du résultat estimé. Prudent : la moindre facture proche du même fournisseur (ALTAIR ou Pennylane, relevé
 * mensuel compris) écarte la livraison, comme une charge d'achats saisie à la main sur ce jour.
 */
export function uninvoicedWarning(
  deliveries: readonly UninvoicedDelivery[],
  invoices: readonly BilledDay[],
  charges: readonly { establishmentId: string | null; category: string; periodStart: string; periodEnd: string }[],
): string | null {
  const invoiceDays = billedDays(invoices);
  const covered = (d: UninvoicedDelivery) => {
    const from = addDays(d.date, -BEFORE),
      to = addDays(d.date, AFTER);
    return invoiceDays(d).some((day) => day >= from && day <= to);
  };
  const goods = charges.filter((c) => c.category === "food" || c.category === "beverage");
  const alone = deliveries.filter(
    (d) =>
      !covered(d) &&
      !goods.some(
        (c) =>
          (!c.establishmentId || c.establishmentId === d.establishmentId) &&
          c.periodStart <= d.date &&
          c.periodEnd >= d.date,
      ),
  );
  if (!alone.length) return null;
  const total = Money.sum(alone.map((d) => Money.of(d.amountHt)));
  const names = [...new Set(alone.map((d) => d.supplier))].sort((a, b) => a.localeCompare(b, "fr"));
  const amount = total.isZero() ? "" : `${total.round().toFixed().replace(".", ",")} € HT`,
    unpriced = unpricedShort(alone.reduce((n, d) => n + d.unpriced, 0));
  const worth = amount ? [amount, unpriced].filter(Boolean).join(" ") : "montant à confirmer";
  const list = names.slice(0, 3).join(", ") + (names.length > 3 ? ` et ${pluriel(names.length - 3, "autre")}` : "");
  return `${pluriel(alone.length, "livraison reçue", "livraisons reçues")} sans facture (${worth} : ${list}) : ${alone.length > 1 ? "elles ne sont pas comptées" : "elle n'est pas comptée"} dans les charges, le résultat est donc surestimé. Enregistrez la facture dans Achats, ou attendez qu'elle arrive de Pennylane.`;
}

/**
 * Retrouve cet avertissement parmi ceux d'un chiffre (C19-218) : les pages l'affichent en clair, il restait sinon dans le détail
 * replié « D'où vient ce chiffre ? ».
 */
export const findUninvoicedWarning = (warnings: readonly string[]): string | null =>
  warnings.find((w) => /^\d+\s?livraisons? reçues? sans facture \(/.test(w)) ?? null;
