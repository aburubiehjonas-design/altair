/** PDF de l'abonnement : facture ou avoir, et mandat signé avec ses conditions. */
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { EDITOR } from "@/lib/site/legal";
import type { InvoiceLine, InvoiceParty } from "@/lib/db/schema/abonnement";
import { dayFr } from "./calendar";
import { parseContract } from "./contract";
import { drawInvoice, type InvoiceSheet } from "./invoice-layout";
import { VAT_PERCENT, centsLabel } from "./pricing";
import { dateFr } from "@/lib/format/premier-du-mois";

export const LEGAL_NOTICES = {
  late_payment_penalties: "En cas de retard de paiement : pénalités au taux de trois fois l'intérêt légal.",
  fixed_recovery_cost: "Indemnité forfaitaire de 40 € pour frais de recouvrement en cas de retard de paiement.",
  discount_terms: "Pas d'escompte pour paiement anticipé.",
};

export type InvoicePdf = {
  number: string;
  kind: "facture" | "avoir";
  buyer: InvoiceParty;
  place: string;
  lines: InvoiceLine[];
  issuedOn: string;
  dueOn: string;
  periodStart: string;
  periodEnd: string;
  htCents: number;
  vatCents: number;
  ttcCents: number;
  payment: InvoicePayment;
};
/** Ce qu'il reste à faire (sous le montant), et l'encadré du paiement ; pas d'encadré pour un avoir. */
export type InvoicePayment = { status: string; box: InvoiceSheet["payment"] };

export function invoicePdf(i: InvoicePdf): Promise<Uint8Array> {
  const credit = i.kind === "avoir";
  return drawInvoice({
    title: credit ? "Avoir" : "Facture",
    number: i.number,
    author: EDITOR.name,
    buyer: {
      name: i.buyer.name,
      lines: [
        i.buyer.address,
        `${i.buyer.postalCode} ${i.buyer.city}`,
        `SIREN ${i.buyer.siren.replace(/(\d{3})(?=\d)/g, "$1 ")}`,
        ...(i.buyer.vatNumber ? [`TVA ${i.buyer.vatNumber}`] : []),
      ],
    },
    facts: [
      ["Date", dayFr(i.issuedOn)],
      ...(credit ? [] : ([["À payer le", dayFr(i.dueOn)]] as [string, string][])),
      ["Période", `du ${dayFr(i.periodStart)} au ${dayFr(i.periodEnd)}`],
      ["Restaurant", i.place],
    ],
    amount: centsLabel(i.ttcCents),
    status: i.payment.status,
    rows: i.lines.map((l) => ({
      // Le restaurant est déjà écrit au-dessus.
      label: l.label.replace(`, ${i.place},`, ","),
      quantity: l.cents ? "1" : "",
      vat: l.cents ? `${VAT_PERCENT} %` : "",
      amount: l.cents ? centsLabel(l.cents) : "",
    })),
    totals: [
      ["Total HT", centsLabel(i.htCents)],
      [`TVA ${VAT_PERCENT} %`, centsLabel(i.vatCents)],
    ],
    total: ["Total TTC", centsLabel(i.ttcCents)],
    payment: i.payment.box,
    legal: [
      `${EDITOR.name}, ${EDITOR.form} au capital de ${EDITOR.capital}, ${EDITOR.address}. ${EDITOR.registration}. TVA ${EDITOR.vatNumber}. Prestation de services.`,
      ...(credit ? [] : [Object.values(LEGAL_NOTICES).join(" ")]),
    ],
  });
}

export type ContractPdf = {
  rum: string;
  signedText: string;
  signedHash: string;
  signedAt: Date;
  signerName: string;
  debtorName: string;
  ip: string | null;
};
export function contractPdf(m: ContractPdf): Promise<Uint8Array> {
  const when = dateFr({ timeZone: "Europe/Paris", dateStyle: "long", timeStyle: "medium" }).format(m.signedAt);
  return renderPdf(
    [
      { kind: "title", text: "Abonnement ALTAIR" },
      { kind: "subtitle", text: m.debtorName },
      ...parseContract(m.signedText).flatMap((s): Block[] => [
        { kind: "heading", text: s.title },
        { kind: "list", items: s.items },
      ]),
      { kind: "heading", text: "Signature électronique", keep: 90 },
      {
        kind: "list",
        items: [
          `Signé par ${m.signerName} pour ${m.debtorName}`,
          `Le ${when} (heure de Paris)`,
          ...(m.ip ? [`Adresse de connexion : ${m.ip}`] : []),
          `Empreinte SHA-256 du texte signé : ${m.signedHash}`,
        ],
      },
    ],
    { title: `Abonnement ALTAIR ${m.rum}`, author: EDITOR.name, footer: `Mandat ${m.rum}` },
  );
}
