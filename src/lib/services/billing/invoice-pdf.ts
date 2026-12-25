/** PDF d'une facture enregistrée, avec la façon de la payer au moment où il est demandé. */
import { dayFr, parisDay } from "@/lib/billing/calendar";
import { invoicePdf, type InvoicePayment } from "@/lib/billing/documents";
import { EDITOR } from "@/lib/site/legal";
import type { Invoice, Mandate } from "./invoices";
import type { Creditor } from "./settings";

export function pdfOfInvoice(
  i: Invoice,
  m: Pick<Mandate, "ibanLast4" | "rum" | "creditorId"> | null,
  editor: Creditor | null,
): Promise<Uint8Array> {
  return invoicePdf({ ...i, payment: paymentOf(i, m, editor) });
}

function paymentOf(
  i: Invoice,
  m: Pick<Mandate, "ibanLast4" | "rum" | "creditorId"> | null,
  editor: Creditor | null,
): InvoicePayment {
  if (i.kind === "avoir") return { status: "Cet avoir annule la facture. Rien à payer.", box: null };
  if (i.status === "annulee") return { status: "Facture annulée par un avoir. Rien à payer.", box: null };
  if (i.status === "payee")
    return {
      status: `Payée par ${i.paidBy === "virement" ? "virement" : "prélèvement"} le ${dayFr(parisDay(i.paidAt!))}. Merci.`,
      box: null,
    };
  if (i.status === "a-prelever" || i.status === "en-banque")
    return {
      status: `Prélevée le ${dayFr(i.dueOn)}. Vous n'avez rien à faire.`,
      box: m && {
        title: "Prélèvement SEPA",
        lines: [
          ["Date", `${dayFr(i.dueOn)}, ou dans les jours ouvrés qui suivent`],
          ["Compte", `se terminant par ${m.ibanLast4}`],
          ["Mandat", m.rum],
          ["Créancier", m.creditorId],
        ],
      },
    };
  return {
    status: `À régler par virement au plus tard le ${dayFr(i.dueOn)}.`,
    box: {
      title: "Virement",
      lines: [
        ["Bénéficiaire", EDITOR.name],
        ...(editor ? ([["IBAN", editor.iban.replace(/(.{4})/g, "$1 ").trim()]] as [string, string][]) : []),
        ["Référence", i.number],
      ],
    },
  };
}
