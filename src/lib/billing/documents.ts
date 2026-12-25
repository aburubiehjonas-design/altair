/** PDF de l'abonnement : facture ou avoir, et mandat signé avec ses conditions. */
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { EDITOR } from "@/lib/site/legal";
import type { InvoiceLine, InvoiceParty } from "@/lib/db/schema/abonnement";
import { dayFr } from "./calendar";
import { parseContract } from "./contract";
import { VAT_PERCENT, centsLabel } from "./pricing";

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
  /** Comment la payer ; vide pour un avoir. */
  payment: string[];
};

/** Mentions obligatoires entre professionnels (Code de commerce, art. L441-9, D441-5, R123-237 ; CGI, ann. II, art. 242 nonies A). */
export function invoicePdf(i: InvoicePdf): Promise<Uint8Array> {
  const credit = i.kind === "avoir";
  const blocks: Block[] = [
    { kind: "title", text: `${credit ? "Avoir" : "Facture"} ${i.number}` },
    {
      kind: "table",
      columns: [
        { label: "Vendeur", width: 1 },
        { label: "Client", width: 1 },
      ],
      rows: [
        [
          [
            `${EDITOR.name}, ${EDITOR.form}`,
            `Capital : ${EDITOR.capital}`,
            EDITOR.address,
            EDITOR.registration,
            `TVA : ${EDITOR.vatNumber}`,
          ].join("\n"),
          [
            i.buyer.name,
            i.buyer.address,
            `${i.buyer.postalCode} ${i.buyer.city}`,
            `SIREN ${i.buyer.siren}`,
            ...(i.buyer.vatNumber ? [`TVA : ${i.buyer.vatNumber}`] : []),
          ].join("\n"),
        ],
      ],
    },
    { kind: "space", size: 8 },
    {
      kind: "list",
      items: [
        `Date d'émission : ${dayFr(i.issuedOn)}`,
        ...(credit ? [] : [`À payer au plus tard le : ${dayFr(i.dueOn)}`]),
        `Période : du ${dayFr(i.periodStart)} au ${dayFr(i.periodEnd)}`,
        `Restaurant : ${i.place}`,
        "Catégorie de l'opération : prestation de services",
      ],
    },
    {
      kind: "table",
      columns: [
        { label: "Désignation", width: 5 },
        { label: "Quantité", width: 1, align: "right" },
        { label: "TVA", width: 1, align: "right" },
        { label: "Montant HT", width: 1.5, align: "right" },
      ],
      rows: i.lines.map((l) =>
        l.cents ? [l.label, "1", `${VAT_PERCENT} %`, centsLabel(l.cents)] : [l.label, "", "", ""],
      ),
    },
    { kind: "para", align: "right", text: `Total hors taxes : ${centsLabel(i.htCents)}` },
    { kind: "para", align: "right", text: `TVA ${VAT_PERCENT} % : ${centsLabel(i.vatCents)}` },
    { kind: "para", align: "right", bold: true, text: `Total TTC : ${centsLabel(i.ttcCents)}` },
    { kind: "space", size: 8 },
    ...i.payment.map((text): Block => ({ kind: "para", text })),
    ...(credit ? [] : Object.values(LEGAL_NOTICES).map((text): Block => ({ kind: "para", text, size: 8 }))),
  ];
  return renderPdf(blocks, {
    title: `${credit ? "Avoir" : "Facture"} ${i.number}`,
    author: EDITOR.name,
    footer: `${EDITOR.name} · ${EDITOR.registration} · ${i.number}`,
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
  const when = m.signedAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "long", timeStyle: "medium" });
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
