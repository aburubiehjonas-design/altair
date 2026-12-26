/** Réponses PDF de l'abonnement : facture et document signé, pour le propriétaire ou le fondateur. */
import { open } from "@/lib/auth/secret-box";
import { contractPdf } from "@/lib/billing/documents";
import type { Invoice, Mandate } from "@/lib/services/billing/invoices";
import { pdfOfInvoice } from "@/lib/services/billing/invoice-pdf";
import { creditor } from "@/lib/services/billing/settings";

export const isId = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
export const plainResponse = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

const pdf = (bytes: Uint8Array, name: string) =>
  new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });

export const invoiceResponse = async (i: Invoice, m: Mandate | null) =>
  pdf(await pdfOfInvoice(i, m, await creditor()), `ALTAIR-${i.kind}-${i.number}.pdf`);
export const mandateResponse = async (m: Mandate) =>
  pdf(await contractPdf({ ...m, signedText: open(m.signedTextEnc) }), `ALTAIR-abonnement-${m.rum}.pdf`);
