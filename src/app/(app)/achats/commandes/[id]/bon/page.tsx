import { lineQuantityText, supplierComment } from "@/lib/purchasing/order-note";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OTHER, OtherEstablishment, unlessOtherEstablishment } from "@/components/purchasing/other-establishment";
import { requirePage } from "@/lib/auth/session";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { Money, formatEUR, formatUnitPrice } from "@/lib/finance";
import { PrintButton } from "@/components/ui/print-button";
import { orderPdfFileName } from "@/lib/purchasing/order-pdf-link";
import { OrderPdfButton } from "../pdf-button";
import { PRICE_TO_CONFIRM, isUnpriced, noPriceKnown, unpricedInTotal } from "@/lib/purchasing/unpriced-note";
import { formatPhone } from "@/lib/contact";
import { todayParis } from "@/lib/web/scope";

export const metadata: Metadata = { title: "Bon de commande" };
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

export default async function PrintOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("purchases.view");
  const { id } = await params;
  const data = await unlessOtherEstablishment(getOrder(s.ctx, id));
  if (data === OTHER)
    return <OtherEstablishment what="bon de commande" back="/achats/commandes" backLabel="Mes commandes" />;
  if (!data || !data.order.number) notFound();
  const { order: o, supplier, lines } = data;
  const comment = supplierComment(o.comment);
  const prices = lines.map((l) => l.line.unitPriceHt);
  const unknown = noPriceKnown(prices);
  const without = unknown ? "" : unpricedInTotal(prices);
  const file = orderPdfFileName({
    number: o.number!,
    supplier: supplier.name,
    orderedOn: todayParis(o.orderedAt ?? o.createdAt),
  });
  const price = (l: (typeof lines)[number]) =>
    isUnpriced(l.line.unitPriceHt) ? PRICE_TO_CONFIRM : `${formatUnitPrice(l.line.unitPriceHt)} / ${l.unit}`;
  return (
    <div className="mx-auto max-w-3xl rounded-xl border border-border bg-white p-4 text-meta sm:p-8 text-black print:max-w-none print:border-0 print:p-0">
      <div className="mb-6 flex items-center justify-between print:hidden">
        <Link href={`/achats/commandes/${id}`} className="text-sm text-gray-600 hover:underline">
          ← Retour à la commande
        </Link>
        <PrintButton app={<OrderPdfButton orderId={id} fileName={file} />} />
      </div>
      <header className="flex flex-wrap justify-between gap-x-6 gap-y-3 border-b border-gray-300 pb-4">
        <div className="shrink-0">
          <h1 className="text-xl font-semibold" data-titre-onglet={`Bon de commande ${o.number}`}>
            Bon de commande
          </h1>
          <p className="mt-1 text-gray-600">{o.number}</p>
        </div>
        <div className="ml-auto text-right">
          <p className="font-semibold">{s.org.name}</p>
          <p className="text-gray-600">Livraison : {data.establishmentName}</p>
          <p className="text-gray-600">Notre numéro client : {data.customerRef ?? "À communiquer"}</p>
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
          {supplier.phone && <p>{formatPhone(supplier.phone)}</p>}
        </div>
        <div className="text-right">
          <p>Date de commande : {o.orderedAt ? day(todayParis(o.orderedAt)) : "—"}</p>
          <p className="font-medium">Livraison souhaitée : {day(o.expectedDate)}</p>
        </div>
      </section>
      <div role="region" aria-label="Produits" tabIndex={0} className="mt-6 overflow-x-auto print:overflow-visible">
        <table className="w-full border-collapse sm:min-w-136 print:min-w-0">
          <thead>
            <tr className="border-b border-gray-400 text-left text-xs uppercase tracking-wider text-gray-600">
              <th className="py-2 max-sm:hidden print:table-cell">Réf.</th>
              <th className="max-sm:py-2">Produit</th>
              <th className="text-right">Quantité</th>
              <th className="text-right max-sm:hidden print:table-cell">Prix HT</th>
              <th className="pl-2 text-right">Montant HT</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.line.id} className="border-b border-gray-200">
                <td className="py-1.5 pr-2 text-gray-600 max-sm:hidden print:table-cell">{l.supplierRef ?? ""}</td>
                <td className="max-sm:py-1.5">
                  {l.name}
                  {/* Au téléphone, la référence et le prix passent sous le nom : ils sortaient de l'écran (C03-352). */}
                  <span className="block text-xs text-gray-600 sm:hidden print:hidden">
                    {[l.supplierRef && `Réf. ${l.supplierRef}`, `prix ${price(l)}`].filter(Boolean).join(" · ")}
                  </span>
                </td>
                <td className="text-right">{lineQuantityText(l.line, l.unit)}</td>
                <td className="text-right max-sm:hidden print:table-cell">{price(l)}</td>
                <td className="pl-2 text-right">
                  {isUnpriced(l.line.unitPriceHt) ? "—" : formatEUR(Money.of(l.line.lineHt))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="ml-auto mt-4 grid w-64 grid-cols-[1fr_auto] gap-y-1">
        <dt>Produits</dt>
        <dd className="text-right">{unknown ? PRICE_TO_CONFIRM : formatEUR(Money.of(o.linesHt))}</dd>
        <dt>Frais de livraison</dt>
        <dd className="text-right">{formatEUR(Money.of(o.deliveryFeeHt))}</dd>
        <dt className="font-semibold">Total HT estimé</dt>
        <dd className="text-right font-semibold">{unknown ? PRICE_TO_CONFIRM : formatEUR(Money.of(o.totalHt))}</dd>
        {without && <dd className="col-span-2 text-right text-xs text-gray-600">{without}</dd>}
      </dl>
      {comment && (
        <p className="mt-6">
          <span className="font-medium">Commentaire :</span> {comment}
        </p>
      )}
      <p className="mt-8 text-xs text-gray-600">
        Prix indicatifs selon nos derniers tarifs connus ; la facture du fournisseur fait foi.
      </p>
    </div>
  );
}
