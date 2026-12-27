import Link from "next/link";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PhoneTable } from "@/components/ui/phone-table";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { lienDe, type DetailVentes, type Vue } from "./analyse-donnees";
import { Coverage, Delta, V } from "./analyse-tableaux";
import { SORTS, trierProduits, type SortKey } from "./tri-produits";

/** Produits vendus, triables, et ceux qui ne se vendent plus depuis la période de comparaison. */
export function ProduitsVendus({ d, vue }: { d: DetailVentes; vue: Vue }) {
  const { cmp, compare, sort } = vue;
  const products = trierProduits(d.products.rows, sort);
  return (
    <Card className="mt-6" data-section="products">
      <CardTitle
        wrap
        hint="Produits tels que libellés dans la caisse (regroupés sans tenir compte des majuscules, accents et espaces). Prix moyen = encaissé après remise."
        action={
          <span className="flex shrink-0 gap-0.5 rounded-btn bg-surface-2 p-0.5 text-xs">
            {(Object.keys(SORTS) as SortKey[]).map((sk) => (
              <Link
                key={sk}
                href={`/ventes/analyse?${lienDe(d, vue, { tri: sk })}`}
                aria-current={sk === sort ? "true" : undefined}
                className={
                  sk === sort
                    ? "whitespace-nowrap rounded-lg bg-surface px-2.5 py-1 font-semibold text-accent shadow-xs"
                    : "whitespace-nowrap rounded-lg px-2.5 py-1 font-medium text-muted hover:text-fg"
                }
              >
                {SORTS[sk]}
              </Link>
            ))}
          </span>
        }
      >
        Produits vendus
      </CardTitle>
      {products.length === 0 ? (
        <p className="text-sm text-muted">Donnée manquante : {d.products.coverage.warnings[0]}</p>
      ) : (
        <div className="max-h-144 overflow-auto">
          <PhoneTable className={`${tableClass} [&_th.text-right]:text-right [&_td]:whitespace-nowrap`}>
            <thead>
              <tr>
                <th>Produit</th>
                <th>Catégorie</th>
                <th className="text-right">Quantité</th>
                <th className="text-right">CA HT</th>
                <th className="text-right">Part</th>
                <th className="text-right">Prix moyen TTC</th>
                <th className="text-right">Tickets</th>
                <th className="text-right">Présence</th>
                <th className="text-right">Offerts TTC</th>
                {compare && (
                  <>
                    <th className="text-right">CA HT {cmp === "n1" ? "N-1" : "préc."}</th>
                    <th className="text-right">Évol.</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {products.map((r) => (
                <tr key={r.key} data-product={r.label}>
                  {/* Le produit en premier : au téléphone, il est le titre de sa carte (le rang seul n'y disait rien). */}
                  <td>
                    <span className="num mr-2 inline-block min-w-5 text-xs font-normal text-muted">
                      {r.rank}
                      {r.previousRank !== null && r.previousRank !== r.rank && (
                        <span
                          className={`ml-1 ${r.previousRank > r.rank ? "text-success" : "text-danger"}`}
                          title={`Rang sur la période de comparaison : ${r.previousRank}`}
                        >
                          {r.previousRank > r.rank ? "▲" : "▼"}
                        </span>
                      )}
                    </span>
                    {r.label}
                    {r.code && <span className="ml-1 text-xs text-muted">({r.code})</span>}
                  </td>
                  <td className="text-xs text-muted">{r.category ?? "—"}</td>
                  <td className="text-right">
                    <V f={r.quantity} />
                  </td>
                  <td className="text-right">
                    <V f={r.ht} />
                  </td>
                  <td className="text-right">
                    <V f={r.sharePct} />
                  </td>
                  <td className="text-right">
                    <V f={r.averagePriceTtc} />
                  </td>
                  <td className="text-right">
                    <V f={r.tickets} />
                  </td>
                  <td className="text-right">
                    <V f={r.attachRatePct} />
                  </td>
                  <td className="text-right">
                    <V f={r.compTtc} />
                  </td>
                  {compare && (
                    <>
                      <td className="text-right">
                        <V f={r.previousHt} />
                      </td>
                      <td className="text-right">
                        <Delta cur={r.ht} prev={r.previousHt} />
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </PhoneTable>
          <MotsDuTableau
            mots={{
              Part: "Sur 100 € de ventes hors taxes, combien viennent de ce produit.",
              Présence: "Sur 100 tickets, combien contiennent ce produit.",
              "Offerts TTC":
                "La valeur, au prix de la carte, de ce qui a été offert. Elle n'est pas comptée dans les ventes.",
            }}
          />
        </div>
      )}
      <Coverage f={d.products.coverage} />
      {d.products.previousCoverage?.warnings.map((w) => (
        <p key={w} className="mt-2 text-xs text-muted" data-previous-coverage>
          {w}
        </p>
      ))}
      {d.products.gone.length > 0 && (
        <details className="mt-3" data-section="products-gone">
          <summary className="cursor-pointer text-sm font-medium">
            {pluriel(d.products.goneCount, "produit vendu")} sur la période de comparaison mais pas sur celle-ci
            {d.products.goneCount > d.products.gone.length && ` (les ${d.products.gone.length} plus gros sont listés)`}
          </summary>
          <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
            {d.products.gone.map((g) => (
              <li key={g.key}>
                {g.label} : <V f={g.previousHt} /> HT, quantité <V f={g.previousQuantity} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}
