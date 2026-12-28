import { unitCount } from "@/lib/format/quantite";
import { listInvoices } from "@/lib/services/purchasing/purchases";
import { listOffers } from "@/lib/services/purchasing/supplier-offers-lecture";
import { Money, comparisonBase, formatEUR, formatUnitPrice, normalizedOfferPrice } from "@/lib/finance";
import { type InvoiceRow } from "./invoice-table";
import { type OfferRow } from "./offer-table";

const day = (d: string) => d.split("-").reverse().join("/");

/** Factures et avoirs de la fiche, un avoir en négatif. */
export function lignesFactures(invoices: Awaited<ReturnType<typeof listInvoices>>): InvoiceRow[] {
  return invoices.map(({ inv, establishmentName }) => {
    const credit = inv.kind === "credit_note";
    const amount = (v: string) => formatEUR(credit ? Money.of(v).negate() : Money.of(v));
    return {
      id: inv.id,
      number: inv.invoiceNumber,
      credit,
      place: establishmentName,
      date: day(inv.invoiceDate),
      ht: amount(inv.totalHt),
      ttc: amount(inv.totalTtc),
    };
  });
}

/** Offres de la fiche, avec le prix ramené au kilo, au litre ou à l'unité. */
export function lignesOffres(offers: Awaited<ReturnType<typeof listOffers>>): OfferRow[] {
  return offers.map(({ offer, itemName, itemUnit }) => {
    const base = comparisonBase(itemUnit);
    const n = normalizedOfferPrice(offer, base);
    return {
      id: offer.id,
      itemId: offer.itemId,
      name: itemName,
      ref: offer.supplierRef ?? "—",
      price: formatUnitPrice(offer.priceHt),
      content: unitCount(offer.contentQuantity, offer.contentUnit),
      normalized: n.value ? `${formatUnitPrice(n.value)} ${base.label}` : null,
      missing: n.value ? null : n.reason,
      date: offer.priceDate ? day(offer.priceDate) : "—",
      normalizedSame: !!n.value && formatUnitPrice(n.value) === formatUnitPrice(offer.priceHt),
    };
  });
}
