/**
 * Factures d'ALTAIR d'un mois, pour le comptable (C14-165) : factures et avoirs émis, TVA et paiement. Comptes supprimés
 * compris, car une facture se garde dix ans. Lecture seule ; chaque téléchargement s'écrit au journal.
 */
import { and, asc, gte, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { monthEnd, parisDay } from "@/lib/billing/calendar";
import { csvTable } from "@/lib/web/csv";
import { writeAudit } from "@/lib/services/core/audit";
import { PlatformActionError, assertPlatformAdmin } from "@/lib/services/platform/platform";
import { euros } from "./revenue";

const I = schema.billingInvoices;

const STATUS: Record<(typeof I.$inferSelect)["status"], string> = {
  "a-prelever": "À prélever",
  "en-banque": "Prélèvement en cours",
  "a-regler": "À régler",
  payee: "Payée",
  annulee: "Annulée par un avoir",
};
/** « 10/04/2027 » : lu comme une date par un tableur. */
const day = (iso: string) => iso.split("-").reverse().join("/");
const PAID_BY = { prelevement: "Prélèvement", virement: "Virement" } as const;

/** Mois où au moins une facture a été émise, du plus récent au plus ancien (« 2027-05 »). */
export async function invoiceMonths(adminUserId: string, dbx: DB = defaultDb): Promise<string[]> {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const month = sql<string>`to_char(${I.issuedOn}, 'YYYY-MM')`;
    const rows = await dbx.selectDistinct({ month }).from(I);
    return rows
      .map((r) => r.month)
      .sort()
      .reverse();
  });
}

export async function invoicesCsv(
  adminUserId: string,
  month: string,
  meta: { ip: string | null },
  dbx: DB = defaultDb,
): Promise<{ fileName: string; body: string }> {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new PlatformActionError("Choisissez un mois.");
    const from = `${month}-01`;
    const rows = await dbx
      .select()
      .from(I)
      .where(and(gte(I.issuedOn, from), lte(I.issuedOn, monthEnd(from))))
      .orderBy(asc(I.issuedOn), asc(I.number));
    if (!rows.length) throw new PlatformActionError("Aucune facture émise ce mois-là.");
    const total = (k: "htCents" | "vatCents" | "ttcCents") => euros(rows.reduce((n, i) => n + i[k], 0));
    const body = csvTable(
      [
        "Date",
        "Numéro",
        "Type",
        "Client",
        "SIREN",
        "Restaurant",
        "Période du",
        "au",
        "HT (€)",
        "TVA (€)",
        "TTC (€)",
        "État",
        "Payée le",
        "Moyen",
      ],
      [
        ...rows.map((i) => [
          day(i.issuedOn),
          i.number,
          i.kind === "avoir" ? "Avoir" : "Facture",
          i.buyer.name,
          i.buyer.siren,
          i.place,
          day(i.periodStart),
          day(i.periodEnd),
          euros(i.htCents),
          euros(i.vatCents),
          euros(i.ttcCents),
          i.kind === "avoir" ? "Avoir émis" : STATUS[i.status],
          i.kind === "facture" && i.paidAt ? day(parisDay(i.paidAt)) : "",
          i.kind === "facture" && i.paidBy ? PAID_BY[i.paidBy] : "",
        ]),
        ["Total du mois", "", "", "", "", "", "", "", total("htCents"), total("vatCents"), total("ttcCents")],
      ],
    );
    const fileName = `altair-factures-${month}.csv`;
    await dbx.transaction((tx) =>
      writeAudit(tx, {
        organizationId: null,
        userId: adminUserId,
        action: "platform.billing_invoices_export",
        entityType: "platform",
        after: { fileName },
        ip: meta.ip,
      }),
    );
    return { fileName, body };
  });
}
