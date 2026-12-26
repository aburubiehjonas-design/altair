import Link from "next/link";
import { centsLabel } from "@/lib/billing/pricing";
import { pluriel } from "@/lib/format/pluriel";
import type { Revenue } from "@/lib/services/billing/revenue";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";

/** Tableau entier au téléphone : colonnes resserrées, titres sur deux lignes, jamais coupé à droite (C14-162). */
export const fitTable = `${tableClass} max-sm:table! max-sm:[&_td]:min-w-0! max-sm:[&_td]:px-1.5! max-sm:[&_th]:px-1.5!`;

export const moisFr = (m: string) => {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString("fr-FR", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
};

/** Revenus d'ALTAIR : ce que rapportent les abonnements, les essais, et douze mois de factures (C14-021). */
export function RevenueCard({ revenue: r }: { revenue: Revenue }) {
  const { paying, upcoming, trials } = r;
  const first = r.months.findIndex((m) => m.places > 0 || m.billedHt !== 0 || m.receivedTtc !== 0);
  const tiles: [string, string, string][] = [
    [
      "Revenu par mois (MRR)",
      centsLabel(paying.ht),
      `HT, ${pluriel(paying.places, "restaurant abonné", "restaurants abonnés")}`,
    ],
    ["Revenu sur un an (ARR)", centsLabel(paying.ht * 12), "HT, douze fois le mois en cours"],
    [
      "Signés, encore gratuits",
      centsLabel(upcoming.ht),
      `HT par mois à venir, ${pluriel(upcoming.places, "restaurant")}`,
    ],
    [
      "Abonnés après l'essai",
      trials.rate === null ? "Donnée manquante" : `${trials.rate}\u00a0%`,
      `${pluriel(trials.running, "essai")} en cours, ${pluriel(trials.ended, "fini")} sans abonnement`,
    ],
  ];
  return (
    <Card data-chiffres-revenus>
      <CardTitle hint="D'après les contrats signés et les factures d'abonnement. La comptabilité officielle reste dans Pennylane.">
        Revenus d&apos;ALTAIR
      </CardTitle>
      {!r.open && (
        <p className="mb-3 text-sm text-muted">
          Les abonnements sont encore fermés :{" "}
          <Link href="/plateforme/abonnements/reglages" className="text-accent hover:underline">
            ajoutez votre identifiant créancier et votre IBAN
          </Link>
          .
        </p>
      )}
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(([label, value, hint]) => (
          <div key={label} className="rounded-tile border border-border px-4 py-3">
            <dt className="text-xs text-muted">{label}</dt>
            <dd>
              <span className="num mt-0.5 block text-body font-semibold text-fg">{value}</span>
              <span className="block text-xs text-muted">{hint}</span>
            </dd>
          </div>
        ))}
      </dl>
      {first < 0 ? (
        <p className="mt-3 text-sm text-muted">Aucune facture d&apos;abonnement pour le moment.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className={fitTable}>
            <thead>
              <tr>
                <th scope="col" className="whitespace-normal!">
                  Mois
                </th>
                <th scope="col" className="whitespace-normal! text-right">
                  Facturé HT
                </th>
                <th scope="col" className="whitespace-normal! text-right">
                  Reçu TTC
                </th>
                <th scope="col" className="whitespace-normal! text-right">
                  Restaurants
                </th>
              </tr>
            </thead>
            <tbody>
              {r.months.slice(first).map((m) => (
                <tr key={m.month} data-revenu={m.month}>
                  <td className="text-sm">
                    {moisFr(m.month)}
                    {m === r.months.at(-1) && <span className="block text-xs text-muted">en cours</span>}
                  </td>
                  <td className="num text-right">{centsLabel(m.billedHt)}</td>
                  <td className="num text-right">{centsLabel(m.receivedTtc)}</td>
                  <td className="num text-right">
                    {m.places}
                    {(m.joined > 0 || m.left > 0) && (
                      <span className="block text-xs text-muted">
                        {[m.joined > 0 && `+ ${m.joined}`, m.left > 0 && `− ${m.left}`].filter(Boolean).join(" · ")}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted">
        Facturé : factures du mois moins les avoirs. Restaurants : ceux dont le mois est facturé, avec les arrivées et
        les départs.{" "}
        <Link href="/plateforme/abonnements" className="text-accent hover:underline">
          Voir les abonnements
        </Link>
      </p>
    </Card>
  );
}
