/** PDF d'une facture enregistrée, avec la façon de la payer au moment où il est demandé. */
import { dayFr, parisDay } from "@/lib/billing/calendar";
import { invoicePdf } from "@/lib/billing/documents";
import type { Invoice, Mandate } from "./invoices";
import type { Creditor } from "./settings";

export function pdfOfInvoice(
  i: Invoice,
  m: Pick<Mandate, "ibanLast4" | "rum" | "creditorId"> | null,
  editor: Creditor | null,
): Promise<Uint8Array> {
  const debit = m
    ? `Prélèvement SEPA le ${dayFr(i.dueOn)} ou dans les jours ouvrés qui suivent, sur le compte se terminant par ${m.ibanLast4}. Mandat ${m.rum}, identifiant créancier ${m.creditorId}.`
    : "Prélèvement SEPA.";
  const payment =
    i.kind === "avoir"
      ? []
      : i.status === "a-prelever" || i.status === "en-banque"
        ? [debit]
        : i.status === "payee"
          ? [`Payée par ${i.paidBy === "virement" ? "virement" : "prélèvement"} le ${dayFr(parisDay(i.paidAt!))}.`]
          : i.status === "annulee"
            ? ["Facture annulée par un avoir."]
            : [
                `À régler par virement${editor ? ` sur l'IBAN ${editor.iban.replace(/(.{4})/g, "$1 ").trim()}` : ""}, avec la référence ${i.number}.`,
              ];
  return invoicePdf({ ...i, payment });
}
