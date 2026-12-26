import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { Card, CardTitle, buttonClass, tableClass } from "@/components/ui/primitives";
import { PhoneFold } from "@/components/ui/phone-fold";
import { FigureCard, StatusBadge, formatFigure } from "@/components/finance/figure";
import { SalesBreakdownCard } from "@/components/finance/sales-breakdown";
import type { ResultData } from "./resultat-donnees";

/** Tickets, TVA, paiements et répartitions des ventes. */
export function SalesSection({
  canTeam,
  sales,
  scope,
}: {
  canTeam: ResultData["canTeam"];
  sales: NonNullable<ResultData["sales"]>;
  scope: ResultData["scope"];
}) {
  return (
    <section className="mt-8 space-y-4" aria-label="Ventes">
      <h2 className="flex flex-wrap items-center justify-between gap-2 text-lead font-bold text-fg">
        Ventes
        <Link
          href={`/ventes/analyse?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to })}`}
          className={buttonClass("secondary", "sm")}
        >
          Ventes détaillées (produits, heures, serveurs, tickets)
        </Link>
      </h2>
      <PhoneFold label="Tickets, TVA et détail des ventes">
        <div className="grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <FigureCard compact figure={sales.tickets} />
          <FigureCard compact figure={sales.averageTicketTtc} />
          <FigureCard compact figure={sales.averageTicketHt} />
          <FigureCard compact figure={sales.vatCollected} />
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          <Card>
            <CardTitle hint="Recalculée ligne à ligne depuis les ventes importées : contrôle de gestion, pas la déclaration de TVA.">
              TVA collectée par taux
            </CardTitle>
            {sales.vatByRate.length === 0 ? (
              <p className="text-sm text-muted">Donnée manquante : aucune vente importée sur la période.</p>
            ) : (
              <div className="overflow-x-auto">
                <PhoneTable className={tableClass}>
                  <thead>
                    <tr>
                      <th>Taux</th>
                      <th className="text-right">HT</th>
                      <th className="text-right">TVA</th>
                      <th className="text-right">TTC</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sales.vatByRate.map((v) => (
                      <tr key={v.rate}>
                        <td>{v.label}</td>
                        <td className="num text-right">{formatFigure(v.ht)}</td>
                        <td className="num text-right">{formatFigure(v.vat)}</td>
                        <td className="num text-right">{formatFigure(v.ttc)}</td>
                      </tr>
                    ))}
                  </tbody>
                </PhoneTable>
              </div>
            )}
          </Card>
          <Card>
            <CardTitle
              hint={
                sales.paymentCoverage.value
                  ? `${sales.paymentCoverage.value.replace(".", ",")} % des lignes portent un mode de paiement.`
                  : undefined
              }
            >
              Répartition par mode de paiement
            </CardTitle>
            {sales.paymentSplit.length === 0 ? (
              <p className="text-sm text-muted">
                Donnée manquante :{" "}
                {sales.paymentCoverage.warnings[0] ?? "aucun mode de paiement dans les ventes importées."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <PhoneTable className={tableClass}>
                  <thead>
                    <tr>
                      <th>Mode</th>
                      <th className="text-right">Encaissé TTC</th>
                      <th className="text-right">Part</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sales.paymentSplit.map((p) => (
                      <tr key={p.method}>
                        <td>{p.method}</td>
                        <td className="num text-right">{formatFigure(p.ttc)}</td>
                        <td className="num text-right">
                          {p.sharePct.value === null ? "Donnée manquante" : formatFigure(p.sharePct)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </PhoneTable>
                {sales.paymentSingleMethodLimit && (
                  <p className="mt-2 text-xs text-muted">
                    Un ticket payé avec plusieurs moyens de paiement n&apos;est pas représentable dans le format simple
                    (un mode par ligne) : importez au format détaillé avec des lignes de paiement.
                  </p>
                )}
              </div>
            )}
          </Card>
        </div>
        <div className="grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <FigureCard compact figure={sales.discountsTtc} />
          <FigureCard compact figure={sales.compsTtc} />
          <FigureCard compact figure={sales.discountRatePct} />
        </div>
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <SalesBreakdownCard
            title="Ventes par famille"
            firstColumn="Famille"
            breakdown={sales.byFamily}
            testId="family"
          />
          <SalesBreakdownCard
            title="Ventes par catégorie"
            firstColumn="Catégorie"
            breakdown={sales.byCategory}
            testId="category"
          />
          <SalesBreakdownCard
            title="Ventes par service"
            firstColumn="Service"
            breakdown={sales.byService}
            testId="service"
          />
          <SalesBreakdownCard
            title="Ventes par heure"
            firstColumn="Heure"
            breakdown={sales.byHour}
            bars
            testId="hour"
          />
          <SalesBreakdownCard
            title="Ventes par canal"
            firstColumn="Canal"
            breakdown={sales.byChannel}
            testId="channel"
          />
          {canTeam && (
            <SalesBreakdownCard
              title="Ventes par serveur"
              firstColumn="Serveur"
              breakdown={sales.byServer}
              testId="server"
            />
          )}
        </div>
        <SalesBreakdownCard
          title="20 premiers produits (CA HT)"
          firstColumn="Produit"
          breakdown={sales.topProducts}
          testId="products"
        />
        {sales.unavailable.length > 0 && (
          <Card>
            <CardTitle hint="Ces informations ne figurent pas dans les ventes importées sur la période : rien n'est calculé ni inventé.">
              Non disponible dans les ventes importées
            </CardTitle>
            <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {sales.unavailable.map((u) => (
                <li
                  key={u.key}
                  className="rounded-xl border border-dashed border-border-strong bg-surface/60 p-4 text-sm"
                  data-unavailable={u.key}
                >
                  <p className="font-medium">{u.label}</p>
                  <p className="mt-1">
                    <StatusBadge status="missing" />
                  </p>
                  <p className="mt-1 text-xs text-muted">{u.reason}</p>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </PhoneFold>
    </section>
  );
}
