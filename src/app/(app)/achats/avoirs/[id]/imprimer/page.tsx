import { unitCount } from "@/lib/format/quantite";
import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OTHER, OtherEstablishment, unlessOtherEstablishment } from "@/components/purchasing/other-establishment";
import { requirePage } from "@/lib/auth/session";
import { creditReasonLabel } from "@/lib/services/finance/credit-requests-commun";
import { getCreditRequest } from "@/lib/services/finance/credit-requests-lecture";
import { listCreditPhotos } from "@/lib/services/finance/credit-requests-photos";
import { Money, formatEUR, formatUnitPrice } from "@/lib/finance";
import { PrintButton } from "@/components/ui/print-button";

export const metadata: Metadata = { title: "Demande d'avoir" };
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

export default async function PrintCreditRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("purchases.view");
  const { id } = await params;
  const loaded = await unlessOtherEstablishment(getCreditRequest(s.ctx, id));
  if (loaded === OTHER)
    return <OtherEstablishment what="demande d'avoir" back="/achats/avoirs" backLabel="Demandes d'avoir" />;
  const data = loaded;
  if (!data) notFound();
  const { req: r, supplier, lines, order, invoice } = data;
  const priceGaps = lines.some(({ line: l }) => l.expectedUnitPriceHt && l.deliveredUnitPriceHt);
  const photos = await listCreditPhotos(s.ctx, id);
  return (
    <div className="mx-auto max-w-3xl rounded-xl border border-border bg-white p-4 text-meta sm:p-8 text-black print:max-w-none print:border-0 print:p-0">
      <div className="mb-6 flex items-center justify-between print:hidden">
        <Link href={`/achats/avoirs/${id}`} className="text-sm text-gray-600 hover:underline">
          ← Retour à la demande
        </Link>
        <PrintButton pdf={`/achats/avoirs/${id}/pdf`} />
      </div>
      <header className="flex justify-between gap-6 border-b border-gray-300 pb-4">
        <div>
          <h1 className="text-xl font-semibold" data-titre-onglet={`Demande d'avoir ${r.number}`}>
            Demande d&apos;avoir
          </h1>
          <p className="mt-1 text-gray-600">
            {r.number} · {day(r.requestDate)}
          </p>
        </div>
        <div className="text-right">
          <p className="font-semibold">{s.org.name}</p>
          <p className="text-gray-600">{data.establishmentName}</p>
        </div>
      </header>
      <section className="mt-4 grid grid-cols-2 gap-6">
        <div>
          <p className="text-xs uppercase tracking-wider text-gray-600">Fournisseur</p>
          <p className="font-medium">{supplier.name}</p>
          {supplier.contactName && <p>{supplier.contactName}</p>}
          {supplier.addressLine && <p>{supplier.addressLine}</p>}
          {(supplier.postalCode || supplier.city) && (
            <p>
              {supplier.postalCode} {supplier.city}
            </p>
          )}
          {supplier.email && <p>{supplier.email}</p>}
        </div>
        <div className="text-right">
          {order?.number && <p>Commande : {order.number}</p>}
          {order?.receivedDate && (
            <p>
              Livrée le {day(order.receivedDate)}
              {order.deliveryNoteNumber ? ` · BL ${order.deliveryNoteNumber}` : ""}
            </p>
          )}
          {invoice && (
            <p>
              Facture : {invoice.number} du {day(invoice.date)}
            </p>
          )}
        </div>
      </section>
      <div role="region" aria-label="Produits" tabIndex={0} className="mt-6 overflow-x-auto print:overflow-visible">
        <table className="w-full border-collapse sm:min-w-136 print:min-w-0">
          <thead>
            <tr className="border-b border-gray-400 text-left text-xs uppercase tracking-wider text-gray-600">
              <th className="py-2">Produit</th>
              <th className="max-sm:hidden print:table-cell">Motif</th>
              <th className="text-right">Quantité</th>
              {priceGaps && (
                <>
                  <th className="text-right max-sm:hidden print:table-cell">Prix mercuriale</th>
                  <th className="text-right max-sm:hidden print:table-cell">Prix du BL</th>
                </>
              )}
              <th className="text-right max-sm:hidden print:table-cell">{priceGaps ? "Différence HT" : "Prix HT"}</th>
              <th className="pl-2 text-right">Montant HT</th>
            </tr>
          </thead>
          <tbody>
            {lines.map(({ line: l, supplierRef }) => (
              <tr key={l.id} className="border-b border-gray-200">
                <td className="py-1.5">
                  {l.label}
                  {supplierRef && <span className="text-gray-600"> · réf. {supplierRef}</span>}
                  {/* Au téléphone, le motif et les prix passent sous le nom : ils sortaient de l'écran (C03-353). */}
                  <p className="text-xs text-gray-600 sm:hidden print:hidden">
                    {creditReasonLabel(l.reason)}
                    {priceGaps && l.expectedUnitPriceHt && ` · mercuriale ${formatUnitPrice(l.expectedUnitPriceHt)}`}
                    {priceGaps && l.deliveredUnitPriceHt && ` · BL ${formatUnitPrice(l.deliveredUnitPriceHt)}`}
                    {` · ${priceGaps ? "différence" : "prix"} ${formatUnitPrice(l.unitPriceHt)} / ${l.unit}`}
                  </p>
                  {l.note && <p className="text-xs text-gray-600">{l.note}</p>}
                </td>
                <td className="max-sm:hidden print:table-cell">{creditReasonLabel(l.reason)}</td>
                <td className="text-right">{unitCount(l.quantity, l.unit)}</td>
                {priceGaps && (
                  <>
                    <td className="text-right max-sm:hidden print:table-cell">
                      {l.expectedUnitPriceHt ? formatUnitPrice(l.expectedUnitPriceHt) : "—"}
                    </td>
                    <td className="text-right max-sm:hidden print:table-cell">
                      {l.deliveredUnitPriceHt ? formatUnitPrice(l.deliveredUnitPriceHt) : "—"}
                    </td>
                  </>
                )}
                <td className="text-right max-sm:hidden print:table-cell">
                  {formatUnitPrice(l.unitPriceHt)} / {l.unit}
                </td>
                <td className="pl-2 text-right">{formatEUR(Money.of(l.amountHt))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="ml-auto mt-4 grid w-64 grid-cols-[1fr_auto] gap-y-1">
        <dt className="font-semibold">Total demandé HT</dt>
        <dd className="text-right font-semibold">{formatEUR(Money.of(r.totalHt))}</dd>
      </dl>
      {r.comment && (
        <p className="mt-6">
          <span className="font-medium">Commentaire :</span> {r.comment}
        </p>
      )}
      {photos.length > 0 && (
        <section className="mt-6 break-inside-avoid">
          <p className="mb-2 text-xs uppercase tracking-wider text-gray-600">Photos ({photos.length})</p>
          <div className="grid grid-cols-2 gap-3">
            {photos.map((p, i) => (
              <Img
                key={p.id}
                src={`/achats/avoirs/photo/${p.id}`}
                alt={`Photo ${i + 1}`}
                className="max-h-72 w-full rounded border border-gray-300 object-contain"
              />
            ))}
          </div>
        </section>
      )}
      <p className="mt-8 text-xs text-gray-600">
        Merci de nous adresser l&apos;avoir correspondant en rappelant la référence {r.number}.
      </p>
    </div>
  );
}
