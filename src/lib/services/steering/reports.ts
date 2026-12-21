/**
 * Rapports (lot 8, étape 3) : rapport de gestion d'une période (PDF), exports CSV pour Excel ou le comptable,
 * et envoi automatique par e-mail chaque lundi (semaine écoulée), le 1er du mois (mois écoulé) ou les jours choisis (veille),
 * à l'heure choisie, PDF joint et notification dans ALTAIR (v0.88).
 * Depuis v0.89, un envoi programmé peut aussi être un rapport de fermeture (`kind = fermeture`, la veille, un établissement : `closing-report.ts`).
 * Le rapport réutilise les moteurs existants (résultat estimé, trésorerie, devis, documents) : aucun chiffre recalculé à part.
 * Chaque section n'apparaît que si le rôle peut consulter les données correspondantes.
 */
import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, DATA_STATUS_LABEL, type Period } from "@/lib/finance";
import { bankCategoryLabel } from "@/lib/bank/rules";
import { quoteStatusLabel } from "@/lib/quotes/rules";
import { SALES_CHANNEL_LABEL, type SalesChannel } from "@/lib/imports/sales-csv-v2";
import { csvAmount, csvDoc } from "@/lib/reports/period";
import { listEstablishments } from "@/lib/services/account/structure";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";

import { ReportError } from "@/lib/reports/errors";
export { ReportError };
const frDate = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "");

/* ───────── Exports CSV ───────── */

export const EXPORTS = [
  { code: "ventes", label: "Ventes (lignes)", permission: "sales.view" },
  { code: "ventes_paiements", label: "Paiements de tickets (format v2)", permission: "sales.view" },
  { code: "achats", label: "Factures d'achat", permission: "purchases.view" },
  { code: "banque", label: "Opérations bancaires", permission: "bank.view" },
  { code: "devis", label: "Devis", permission: "quotes.view" },
] as const;

export async function exportCsv(
  ctx: AccessContext,
  code: string,
  selection: string | "all",
  period: Period,
  dbx: DB = defaultDb,
): Promise<{ fileName: string; body: string }> {
  const t = await exportTable(ctx, code, selection, period, dbx);
  return { fileName: `${t.base}.csv`, body: csvDoc(t.head, t.rows) };
}

async function exportTable(ctx: AccessContext, code: string, selection: string | "all", period: Period, dbx: DB) {
  const def = EXPORTS.find((e) => e.code === code);
  if (!def) throw new ReportError("Export inconnu.");
  assertPermission(ctx, def.permission);
  const ids = await resolveEstablishmentScope(ctx, selection, dbx);
  if (!ids.length) throw new PermissionDeniedError("establishment");
  const est = new Map((await listEstablishments(ctx, dbx)).map((r) => [r.e.id, r.e.name]));
  const base = `altair-${code}-${period.from}-${period.to}`;
  let head: string[];
  let rows: (string | number | null)[][];
  if (code === "ventes") {
    const canTeam = hasPermission(ctx, "team.view");
    const s = schema.salesEntries;
    const data = await dbx
      .select()
      .from(s)
      .where(
        and(
          eq(s.organizationId, ctx.organizationId),
          inArray(s.establishmentId, ids),
          gte(s.businessDate, period.from),
          lte(s.businessDate, period.to),
        ),
      )
      .orderBy(asc(s.businessDate), asc(s.ticketRef));
    // Colonnes du format v2 ajoutées EN FIN de ligne : l'ordre des colonnes historiques ne change pas.
    head = [
      "Date",
      "Établissement",
      "Ticket",
      "Catégorie",
      "HT",
      "Taux TVA",
      "TVA",
      "TTC",
      "Couverts",
      "Paiement",
      "Statut",
      "Format",
      "Ligne",
      "Heure",
      "Service",
      "Produit",
      "Quantité",
      "Serveur",
      "Table",
      "Canal",
      "Remise TTC",
      "Offert TTC",
    ];
    rows = data.map((r) => [
      frDate(r.businessDate),
      est.get(r.establishmentId) ?? "",
      r.ticketRef,
      r.category,
      csvAmount(r.amountHt),
      `${Money.of(r.vatRate).mul(100).toFixed().replace(".", ",")} %`,
      csvAmount(r.vatAmount),
      csvAmount(r.amountTtc),
      r.covers,
      r.paymentMethod,
      DATA_STATUS_LABEL[r.dataStatus],
      `v${r.formatVersion}`,
      r.lineRef,
      r.soldTime ? r.soldTime.slice(0, 5) : null,
      r.service,
      r.product,
      r.quantity === null ? null : new D(r.quantity).toFixed().replace(".", ","),
      canTeam ? r.serverName : r.serverName ? "Non communiqué" : null,
      r.tableLabel,
      r.channel ? (SALES_CHANNEL_LABEL[r.channel as SalesChannel] ?? r.channel) : null,
      r.discountTtc === null ? null : csvAmount(r.discountTtc),
      r.compTtc === null ? null : csvAmount(r.compTtc),
    ]);
  } else if (code === "ventes_paiements") {
    const p = schema.salesPayments;
    const data = await dbx
      .select()
      .from(p)
      .where(
        and(
          eq(p.organizationId, ctx.organizationId),
          inArray(p.establishmentId, ids),
          gte(p.businessDate, period.from),
          lte(p.businessDate, period.to),
        ),
      )
      .orderBy(asc(p.businessDate), asc(p.ticketRef));
    head = ["Date", "Établissement", "Ticket", "Mode de paiement", "Montant", "Statut"];
    rows = data.map((r) => [
      frDate(r.businessDate),
      est.get(r.establishmentId) ?? "",
      r.ticketRef,
      r.method,
      csvAmount(r.amountTtc),
      DATA_STATUS_LABEL[r.dataStatus],
    ]);
  } else if (code === "achats") {
    const p = schema.purchaseInvoices;
    const data = await dbx
      .select({ p, supplier: schema.suppliers.name })
      .from(p)
      .innerJoin(schema.suppliers, eq(schema.suppliers.id, p.supplierId))
      .where(
        and(
          eq(p.organizationId, ctx.organizationId),
          inArray(p.establishmentId, ids),
          isNull(p.cancelledAt),
          gte(p.invoiceDate, period.from),
          lte(p.invoiceDate, period.to),
        ),
      )
      .orderBy(asc(p.invoiceDate));
    head = ["Date", "Établissement", "Fournisseur", "Numéro", "Type", "HT", "TVA", "TTC", "Échéance", "Payée le"];
    rows = data.map(({ p: r, supplier }) => [
      frDate(r.invoiceDate),
      est.get(r.establishmentId) ?? "",
      supplier,
      r.invoiceNumber,
      r.kind === "credit_note" ? "Avoir" : "Facture",
      csvAmount(r.totalHt),
      csvAmount(r.totalVat),
      csvAmount(r.totalTtc),
      frDate(r.dueDate),
      frDate(r.paidAt),
    ]);
  } else if (code === "banque") {
    const t = schema.bankTransactions;
    const data = await dbx
      .select({ t, account: schema.bankAccounts.name })
      .from(t)
      .innerJoin(schema.bankAccounts, eq(schema.bankAccounts.id, t.accountId))
      .where(
        and(
          eq(t.organizationId, ctx.organizationId),
          inArray(t.establishmentId, ids),
          gte(t.bookingDate, period.from),
          lte(t.bookingDate, period.to),
          isNull(schema.bankAccounts.archivedAt),
        ),
      )
      .orderBy(asc(t.bookingDate));
    head = ["Date", "Établissement", "Compte", "Libellé", "Montant", "Catégorie", "Note"];
    rows = data.map(({ t: r, account }) => [
      frDate(r.bookingDate),
      est.get(r.establishmentId) ?? "",
      account,
      r.label,
      csvAmount(r.amount),
      bankCategoryLabel(r.category),
      r.note,
    ]);
  } else {
    const q = schema.quotes;
    const data = await dbx
      .select()
      .from(q)
      .where(
        and(
          eq(q.organizationId, ctx.organizationId),
          inArray(q.establishmentId, ids),
          gte(q.issuedOn, period.from),
          lte(q.issuedOn, period.to),
        ),
      )
      .orderBy(asc(q.issuedOn));
    head = [
      "Numéro",
      "Date",
      "Établissement",
      "Client",
      "Société",
      "Objet",
      "Date de l'événement",
      "Personnes",
      "HT",
      "TVA",
      "TTC",
      "Acompte",
      "Acompte reçu le",
      "Statut",
    ];
    rows = data.map((r) => [
      r.number,
      frDate(r.issuedOn),
      est.get(r.establishmentId) ?? "",
      r.clientName,
      r.clientCompany,
      r.title,
      frDate(r.eventDate),
      r.guests,
      csvAmount(r.totalHt),
      csvAmount(r.totalVat),
      csvAmount(r.totalTtc),
      csvAmount(r.depositAmount),
      frDate(r.depositReceivedOn),
      quoteStatusLabel(r.status),
    ]);
  }
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "report.export",
    entityType: "report",
    after: { code, period, establishments: ids.length },
  });
  return { base, label: def.label, head, rows };
}
