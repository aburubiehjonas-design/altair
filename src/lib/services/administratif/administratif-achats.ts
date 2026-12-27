/**
 * Factures d'achat reprises du module Achats (audit 360° chantier 05, C05-015, K-781) : la liste de la période, pour la pièce
 * « Factures d'achat et de vente ». C'est une liste de travail : les originaux et la comptabilité officielle restent dans
 * Pennylane, la pièce n'est donc jamais annoncée complète grâce à elle.
 */
import { parAffichage } from "@/lib/cache/par-affichage";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { renderPdf } from "@/lib/documents/pdf";
import { Money, formatEUR } from "@/lib/finance/money";
import { listInvoices } from "@/lib/services/purchasing/purchases";

export interface PurchaseRow {
  date: string;
  supplier: string;
  number: string;
  credit: boolean;
  /** Montants signés : un avoir est négatif. */
  ht: string;
  vat: string;
  ttc: string;
}
const fr = (iso: string) => iso.split("-").reverse().join("/");
const euros = (x: string) => formatEUR(Money.of(x));

export const canReadPurchases = (ctx: AccessContext) => hasPermission(ctx, "purchases.view");

/** Factures et avoirs non annulés de la période, du plus ancien au plus récent. */
export async function listPurchases(
  ctx: AccessContext,
  establishmentId: string,
  days: { from: string; to: string },
  dbx: DB = defaultDb,
): Promise<PurchaseRow[]> {
  if (!canReadPurchases(ctx)) return [];
  // La vue d'ensemble les demande deux fois : une seule lecture par page (C05-144).
  return parAffichage(dbx, ["factures d'achat", ctx.organizationId, establishmentId, days.from, days.to], () =>
    readPurchases(ctx, establishmentId, days, dbx),
  );
}
async function readPurchases(
  ctx: AccessContext,
  establishmentId: string,
  days: { from: string; to: string },
  dbx: DB,
): Promise<PurchaseRow[]> {
  const rows = await listInvoices(ctx, [establishmentId], days, {}, dbx);
  return rows.reverse().map(({ inv, supplierName }) => {
    const credit = inv.kind === "credit_note";
    const signed = (x: string) => (credit ? Money.zero().sub(Money.of(x)) : Money.of(x)).toFixed();
    return {
      date: inv.invoiceDate,
      supplier: supplierName,
      number: inv.invoiceNumber,
      credit,
      ht: signed(inv.totalHt),
      vat: signed(inv.totalVat),
      ttc: signed(inv.totalTtc),
    };
  });
}

export function purchaseTotals(rows: readonly PurchaseRow[]) {
  const sum = (k: "ht" | "vat" | "ttc") => rows.reduce((a, r) => a.add(Money.of(r[k])), Money.zero()).toFixed();
  return { ht: sum("ht"), vat: sum("vat"), ttc: sum("ttc") };
}

export function purchasesPdf(rows: readonly PurchaseRow[], days: { from: string; to: string }, establishment: string) {
  const t = purchaseTotals(rows);
  return renderPdf(
    [
      { kind: "title", text: "Liste des factures d'achat" },
      { kind: "subtitle", text: `${establishment} · du ${fr(days.from)} au ${fr(days.to)}` },
      {
        kind: "table",
        size: 8,
        columns: [
          { label: "Date", width: 0.9 },
          { label: "Fournisseur", width: 2.4 },
          { label: "Numéro", width: 1.6 },
          { label: "Type", width: 0.7 },
          { label: "HT", width: 1, align: "right" },
          { label: "TVA", width: 1, align: "right" },
          { label: "TTC", width: 1, align: "right" },
        ],
        rows: [
          ...rows.map((r) => [
            fr(r.date),
            r.supplier,
            r.number,
            r.credit ? "Avoir" : "Facture",
            euros(r.ht),
            euros(r.vat),
            euros(r.ttc),
          ]),
          ["", "Total", "", "", euros(t.ht), euros(t.vat), euros(t.ttc)],
        ],
      },
      { kind: "space" },
      {
        kind: "para",
        size: 8,
        text: "Liste tirée des factures enregistrées dans ALTAIR, avoirs en négatif. Elle ne remplace ni les factures originales ni la comptabilité officielle, tenue dans Pennylane.",
      },
    ],
    {
      title: "Liste des factures d'achat",
      author: "ALTAIR",
      subject: establishment,
      footer: `${establishment} · ALTAIR`,
    },
  );
}
