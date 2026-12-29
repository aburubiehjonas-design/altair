import { type DB, db as defaultDb } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { creditReasonLabel, supplierComment } from "@/lib/services/finance/credit-requests-commun";
import { getCreditRequest } from "@/lib/services/finance/credit-requests-lecture";
import { listCreditPhotos, readCreditPhoto } from "@/lib/services/finance/credit-requests-photos";
import { Money, formatEUR, formatUnitPrice } from "@/lib/finance";
import { type Block, renderPdf } from "@/lib/documents/pdf";
import { pluriel } from "@/lib/format/pluriel";
import { unitCount } from "@/lib/format/quantite";
import { publicPhoto } from "@/lib/images/public-photo";

const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

/** Demande d'avoir en PDF (tour 107 de l'appli Commande) : le même contenu que la page imprimée, photos comprises. */
export async function creditRequestPdf(
  ctx: AccessContext,
  id: string,
  org: string,
  dbx: DB = defaultDb,
): Promise<{ bytes: Uint8Array; fileName: string } | null> {
  const data = await getCreditRequest(ctx, id, dbx);
  if (!data) return null;
  const { req: r, supplier, lines, order, invoice } = data;
  const gaps = lines.some(({ line: l }) => l.expectedUnitPriceHt && l.deliveredUnitPriceHt);
  const jpegs: Uint8Array[] = [];
  const photos = await listCreditPhotos(ctx, id, dbx);
  for (const p of photos) {
    const { data: raw, mime } = await readCreditPhoto(ctx, p.id, dbx);
    const j = await publicPhoto(Buffer.from(raw), mime, {
      maxBytes: 1_500_000,
      maxWidth: 1200,
      maxHeight: 1200,
      quality: 82,
      png: false,
    });
    if (j) jpegs.push(j.data);
  }
  const refs = [
    ...(order?.number ? [`Commande : ${order.number}`] : []),
    ...(order?.receivedDate
      ? [`Livrée le ${day(order.receivedDate)}${order.deliveryNoteNumber ? ` · BL ${order.deliveryNoteNumber}` : ""}`]
      : []),
    ...(invoice ? [`Facture : ${invoice.number} du ${day(invoice.date)}`] : []),
  ];
  const address = [
    supplier.contactName,
    supplier.addressLine,
    [supplier.postalCode, supplier.city].filter(Boolean).join(" "),
    supplier.email,
  ].filter(Boolean);
  const blocks: Block[] = [
    { kind: "title", text: "Demande d'avoir" },
    { kind: "subtitle", text: `${r.number} · ${day(r.requestDate)}` },
    { kind: "para", align: "right", bold: true, text: org },
    { kind: "para", align: "right", text: [data.establishmentName, ...refs].join("\n") },
    { kind: "para", bold: true, text: `Fournisseur : ${supplier.name}` },
    ...(address.length ? ([{ kind: "para", text: address.join("\n") }] as Block[]) : []),
    { kind: "space", size: 6 },
    {
      kind: "table",
      size: 8.5,
      columns: [
        { label: "Produit", width: 34 },
        { label: "Motif", width: 18 },
        { label: "Quantité", width: 14, align: "right" },
        ...(gaps
          ? ([
              { label: "Prix mercuriale", width: 15, align: "right" },
              { label: "Prix du BL", width: 15, align: "right" },
            ] as const)
          : []),
        { label: gaps ? "Différence HT" : "Prix HT", width: 18, align: "right" },
        { label: "Montant HT", width: 15, align: "right" },
      ],
      rows: lines.map(({ line: l, supplierRef }) => [
        `${l.label}${supplierRef ? ` · réf. ${supplierRef}` : ""}${l.note ? `\n${l.note}` : ""}`,
        creditReasonLabel(l.reason),
        unitCount(l.quantity, l.unit),
        ...(gaps
          ? [
              l.expectedUnitPriceHt ? formatUnitPrice(l.expectedUnitPriceHt) : "—",
              l.deliveredUnitPriceHt ? formatUnitPrice(l.deliveredUnitPriceHt) : "—",
            ]
          : []),
        `${formatUnitPrice(l.unitPriceHt)} / ${l.unit}`,
        formatEUR(Money.of(l.amountHt)),
      ]),
    },
    { kind: "para", align: "right", bold: true, text: `Total demandé HT : ${formatEUR(Money.of(r.totalHt))}` },
    ...(supplierComment(r.comment) ? ([{ kind: "para", text: `Commentaire : ${r.comment}` }] as Block[]) : []),
    ...(jpegs.length
      ? ([
          { kind: "heading", text: `Photos (${jpegs.length})`, keep: 230 },
          { kind: "photos", jpegs },
        ] as Block[])
      : []),
    ...(jpegs.length < photos.length
      ? ([
          {
            kind: "para",
            size: 8,
            text: `${pluriel(photos.length - jpegs.length, "photo illisible", "photos illisibles")}, à demander au restaurant.`,
          },
        ] as Block[])
      : []),
    {
      kind: "para",
      size: 9,
      text: `Merci de nous adresser l'avoir correspondant en rappelant la référence ${r.number}.`,
    },
  ];
  const bytes = await renderPdf(blocks, {
    title: `Demande d'avoir ${r.number}`,
    author: org,
    footer: `${org} · ${r.number}`,
  });
  return { bytes, fileName: `Demande d'avoir ${r.number}.pdf` };
}
