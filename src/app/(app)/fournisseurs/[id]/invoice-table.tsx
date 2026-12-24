"use client";
import Link from "next/link";
import { LazyDetails } from "@/components/ui/lazy-details";
import { PHONE_CARDS_TROIS } from "@/components/ui/phone-cards";
import { Badge, tableClass } from "@/components/ui/primitives";

/** Facture ou avoir déjà mis en forme par le serveur : la page n'envoie que ces textes. */
export interface InvoiceRow {
  id: string;
  number: string;
  credit: boolean;
  place: string;
  date: string;
  ht: string;
  ttc: string;
}

function Table({ rows, linked }: { rows: readonly InvoiceRow[]; linked: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className={`${tableClass} ${PHONE_CARDS_TROIS}`}>
        <thead>
          <tr>
            <th>N°</th>
            <th>Date</th>
            <th className="text-right">HT</th>
            <th className="text-right">TTC</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="font-medium">
                {linked ? (
                  <Link prefetch={false} href={`/achats/factures/${r.id}`} className="hover:text-accent">
                    {r.number}
                  </Link>
                ) : (
                  r.number
                )}
                {r.credit && (
                  <Badge tone="warning" className="ml-2">
                    Avoir
                  </Badge>
                )}
                <span className="block text-xs font-normal text-muted">{r.place}</span>
              </td>
              <td className="num" data-label="Date">
                {r.date}
              </td>
              <td className="num text-right" data-label="HT">
                {r.ht}
              </td>
              <td className="num text-right text-muted" data-label="TTC">
                {r.ttc}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Factures d'un fournisseur : les `first` plus récentes, puis les autres à l'ouverture du volet (des centaines en un an). */
export function InvoiceTable({
  rows,
  first,
  linked,
}: {
  rows: readonly InvoiceRow[];
  first: number;
  /** Lien vers la facture (réservé à la centrale d'achats). */
  linked: boolean;
}) {
  const rest = rows.length - first;
  return (
    <>
      <Table rows={rows.slice(0, first)} linked={linked} />
      {rest > 0 && (
        <LazyDetails
          className="mt-3"
          data-supplier-invoices-more
          summaryClassName="cursor-pointer py-2 text-sm font-semibold text-accent"
          summary={rest > 1 ? `Afficher les ${rest} pièces plus anciennes` : "Afficher la pièce plus ancienne"}
        >
          {() => <Table rows={rows.slice(first)} linked={linked} />}
        </LazyDetails>
      )}
    </>
  );
}
