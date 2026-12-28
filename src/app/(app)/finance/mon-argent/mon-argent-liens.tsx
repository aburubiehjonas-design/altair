import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { Money, formatEUR } from "@/lib/finance";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { missing } from "./mon-argent-commun";
import type { MyMoneyPageData } from "./mon-argent-donnees";

/** Pertes, marketing et plats de la période. */
export function MoneyLinksSection({
  cur,
  links,
  y1,
}: {
  cur: MyMoneyPageData["cur"];
  links: NonNullable<MyMoneyPageData["links"]>;
  y1: MyMoneyPageData["y1"];
}) {
  return (
    <div className="mt-6 grid items-start gap-6 xl:grid-cols-3" data-section="money-links">
      {links.losses && (
        <Card data-section="money-losses">
          <CardTitle hint="Au prix d'achat, hors retours fournisseur.">Pertes par motif</CardTitle>
          {links.losses.length === 0 ? (
            <p className="text-sm text-muted">Aucune perte déclarée.</p>
          ) : (
            <PhoneTable className={tableClass}>
              <thead>
                <tr>
                  <th>Motif</th>
                  <th className="text-right">{cur?.label}</th>
                  <th className="text-right">{y1?.label}</th>
                </tr>
              </thead>
              <tbody>
                {links.losses.map((l) => (
                  <tr key={l.reason} data-loss={l.reason}>
                    <td>
                      {l.label}
                      <span className="block text-xs text-muted">{l.count} fois</span>
                    </td>
                    <td className="num text-right">
                      {l.amountHt === null ? missing : formatEUR(Money.of(l.amountHt))}
                    </td>
                    <td className="num text-right text-muted">
                      {l.previousHt === null ? "—" : formatEUR(Money.of(l.previousHt))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </PhoneTable>
          )}
        </Card>
      )}
      <Card data-section="money-marketing">
        <CardTitle hint="Dépenses Marketing face au CA et aux tickets.">Marketing</CardTitle>
        {links.marketing.every((m) => m.spendHt === null) ? (
          <p className="text-sm text-muted" data-no-marketing>
            Aucune dépense Marketing enregistrée sur ces périodes.
          </p>
        ) : (
          <PhoneTable className={tableClass}>
            <thead>
              <tr>
                <th>
                  <span className="sr-only">Poste</span>
                </th>
                <th className="text-right">Dépensé</th>
                <th className="text-right">CA HT</th>
                <th className="text-right">Tickets</th>
              </tr>
            </thead>
            <tbody>
              {links.marketing.map((m) => {
                const sh =
                  m.spendHt && m.revenueHt && Money.of(m.revenueHt).amount.gt(0)
                    ? `${Money.of(m.spendHt).amount.div(Money.of(m.revenueHt).amount).times(100).toDecimalPlaces(1).toFixed(1).replace(".", ",")} %`
                    : null;
                return (
                  <tr key={m.label} data-marketing={m.label}>
                    <td>{m.label}</td>
                    <td className="num text-right">
                      {m.spendHt === null ? "—" : formatEUR(Money.of(m.spendHt))}
                      {sh && <span className="block text-xs text-muted">{sh} du CA</span>}
                    </td>
                    <td className="num text-right text-muted">
                      {m.revenueHt === null ? "—" : formatEUR(Money.of(m.revenueHt))}
                    </td>
                    <td className="num text-right text-muted" data-tickets={m.groupedSales ? "groupees" : undefined}>
                      {m.tickets === null ? (
                        m.groupedSales ? (
                          <span
                            data-manque="La caisse envoie des ventes regroupées, pas un ticket par client."
                            className="text-xs"
                            title="La caisse envoie des ventes regroupées, pas un ticket par client."
                          >
                            Donnée manquante
                          </span>
                        ) : (
                          "—"
                        )
                      ) : (
                        m.tickets.toLocaleString("fr-FR")
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </PhoneTable>
        )}
      </Card>
      {links.dishes && (
        <Card data-section="money-dishes">
          <CardTitle hint="Hausse fournisseur : prix de la carte à revoir.">Plats à revoir</CardTitle>
          {links.dishes.length === 0 ? (
            <p className="text-sm text-muted">Aucun plat touché par une hausse.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {links.dishes.map((d) => (
                <li key={d.id} className="flex items-start justify-between gap-3 py-2" data-dish={d.id}>
                  <span>
                    <Link className="font-medium hover:text-accent hover:underline" href={`/menus/${d.id}`}>
                      {d.name}
                    </Link>
                    <span className="block text-xs text-muted">
                      {d.products.slice(0, 2).join(", ")}
                      {d.products.length > 2 ? "…" : ""}
                    </span>
                  </span>
                  <span className="num shrink-0 text-right">
                    <span className="text-danger">+{formatEUR(Money.of(d.extraPerPortion))}</span>
                    <span className="block text-xs text-muted">
                      par portion{d.foodCostAfter ? ` · ${d.foodCostAfter.replace(".", ",")} %` : ""}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs">
            <Link className="font-medium text-accent hover:underline" href="/achats/prix/hausses">
              Voir les hausses
            </Link>
          </p>
        </Card>
      )}
    </div>
  );
}
