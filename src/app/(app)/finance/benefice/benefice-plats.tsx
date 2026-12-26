import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PhoneTable } from "@/components/ui/phone-table";
import { LienIci } from "@/components/ui/lien-ici";
import { Money, formatEUR } from "@/lib/finance";
import { contextSummary } from "@/lib/context/parsers";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { frDate, money, moneySigned, qty, TABLET_TIGHT } from "./benefice-commun";
import type { ProfitPageData } from "./benefice-donnees";

/** Ce que chaque plat rapporte. */
export function ProfitDishesCard({
  data,
  dishes,
}: {
  data: NonNullable<ProfitPageData["data"]>;
  dishes: NonNullable<ProfitPageData["dishes"]>;
}) {
  return (
    <Card className="mt-6" data-section="profit-dishes">
      <CardTitle hint="Pour chaque plat vendu : le prix de ses ingrédients d'après vos dernières factures, puis sa part des salaires, des autres charges et de l'impôt estimé. Un plat qui se vend beaucoup porte une plus grande part. C'est une répartition de gestion, pas une règle comptable.">
        Ce que rapporte chaque plat vendu
        {data.period.from === data.period.to
          ? `, ${frDate(data.period.from)}`
          : `, du ${frDate(data.period.from)} au ${frDate(data.period.to)}`}
      </CardTitle>
      {!dishes.hasSales ? (
        <p className="text-sm text-muted">
          Aucune vente détaillée par produit sur la période : importez les ventes au format détaillé (ou reliez la
          caisse) pour voir la marge de chaque plat.
        </p>
      ) : (
        <>
          <p className="mb-2 text-xs text-muted">
            Charges réparties :{" "}
            {dishes.overheadRatePct === null
              ? "Donnée manquante"
              : `${dishes.overheadRatePct.replace(".", ",")} % du CA HT`}{" "}
            (masse salariale + autres charges) · impôt estimé :{" "}
            {dishes.taxRatePct === null ? "Donnée manquante" : `${dishes.taxRatePct.replace(".", ",")} % du bénéfice`}
            {dishes.revenueCoveragePct !== null && (
              <> · plats chiffrés : {dishes.revenueCoveragePct.replace(".", ",")} % du CA HT</>
            )}
          </p>
          <div className="overflow-x-auto">
            <PhoneTable className={`${tableClass} ${TABLET_TIGHT}`}>
              <thead>
                <tr>
                  <th>Plat</th>
                  <th className="text-right">Vendus</th>
                  <th className="text-right">Prix moyen HT</th>
                  <th className="text-right">CA HT</th>
                  <th className="text-right">Coût matière</th>
                  <th className="text-right">Marge matière</th>
                  <th className="text-right">Part des charges</th>
                  <th className="text-right">Avant impôt</th>
                  <th className="text-right">Après impôt</th>
                  <th className="text-right">Après impôt par plat</th>
                </tr>
              </thead>
              <tbody>
                {dishes.rows.map((r) => (
                  <tr key={r.key} data-dish={r.key}>
                    <td>
                      {r.label}
                      <span className="block text-xs text-muted">{r.group}</span>
                    </td>
                    <td className="num text-right">{qty(r.quantity)}</td>
                    <td className="num text-right text-muted">{money(r.unitPrice)}</td>
                    <td className="num text-right">{money(r.revenueHt)}</td>
                    <td className="num text-right text-muted">{money(r.materialCost)}</td>
                    <td className="num text-right">{moneySigned(r.margin)}</td>
                    <td className="num text-right text-muted">{money(r.overhead)}</td>
                    <td className="num text-right">{moneySigned(r.profitBeforeTax)}</td>
                    <td className="num text-right font-semibold">{moneySigned(r.profitAfterTax)}</td>
                    <td className="num text-right font-semibold">{moneySigned(r.unitProfitAfterTax)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td className="whitespace-nowrap">Total des plats</td>
                  <td />
                  <td />
                  <td className="num text-right">{money(dishes.totals.revenueHt)}</td>
                  <td className="num text-right">{money(dishes.totals.materialCost)}</td>
                  <td className="num text-right">{moneySigned(dishes.totals.margin)}</td>
                  <td />
                  <td className="num text-right">{moneySigned(dishes.totals.profitBeforeTax)}</td>
                  <td className="num text-right">{moneySigned(dishes.totals.profitAfterTax)}</td>
                  <td />
                </tr>
              </tbody>
            </PhoneTable>
          </div>
          <MotsDuTableau
            mots={{
              "Coût matière": "Le prix des ingrédients des plats vendus, d'après vos fiches techniques.",
              "Marge matière": "Les ventes du plat moins ses ingrédients.",
              "Part des charges":
                "La part des salaires et des autres charges que ce plat doit payer, selon son poids dans les ventes.",
              "Avant impôt": "Ce que le plat laisse une fois les ingrédients et sa part des charges payés.",
            }}
          />
          {dishes.uncosted && (
            <p className="mt-2 text-xs text-muted" data-dishes-uncosted>
              {pluriel(dishes.uncosted.count, "plat")} sans coût matière connu : {money(dishes.uncosted.revenueHt)} de
              CA HT dans le total, mais ni dans la marge ni dans le bénéfice.
            </p>
          )}
          {dishes.materialGap?.diff != null && (
            <p className="mt-2 text-xs" data-material-gap>
              Coût matière d&apos;après les fiches : {formatEUR(Money.of(dishes.materialGap.theoretical))} ·
              marchandises réellement consommées ou achetées : {formatEUR(Money.of(dishes.materialGap.actual!))} · écart{" "}
              {formatEUR(Money.of(dishes.materialGap.diff))}.
              <span className="text-muted">
                {" "}
                Un écart positif vient des pertes, offerts, portions plus généreuses, boissons et produits vendus sans
                fiche, ou d&apos;achats stockés.
              </span>
            </p>
          )}
          {dishes.notAnalysed.length > 0 && (
            <p className="mt-1 text-xs text-warning">
              {pluriel(dishes.notAnalysed.length, "produit vendu")} sans fiche technique reliée :{" "}
              {dishes.notAnalysed
                .slice(0, 8)
                .map((x) => x.label)
                .join(", ")}
              {dishes.notAnalysed.length > 8 ? "…" : ""} (
              <LienIci className="text-accent hover:underline" href="/menus/correspondances">
                associer les produits à leurs fiches
              </LienIci>
              ).
            </p>
          )}
        </>
      )}
    </Card>
  );
}

/** Météo, vacances et événements de la période. */
export function ProfitContextCard({
  context,
  data,
}: {
  context: NonNullable<ProfitPageData["context"]>;
  data: NonNullable<ProfitPageData["data"]>;
}) {
  return (
    <Card className="mt-6" data-section="profit-context">
      <CardTitle hint="Données publiques gratuites, lues automatiquement une fois par jour : météo de Paris-Montsouris (Météo-France, Licence Ouverte) et taux d'occupation des hôtels à Paris (INSEE). Pour comprendre une bonne ou une mauvaise période, pas pour la calculer.">
        Contexte à Paris : météo et hôtels
      </CardTitle>
      <div className="grid gap-4 sm:grid-cols-2">
        {[
          { title: "Période affichée", p: data.period },
          ...(data.comparePeriod ? [{ title: "Période comparée", p: data.comparePeriod }] : []),
        ].map(({ title, p }) => {
          const c = contextSummary(context.weather, context.hotels, p);
          return (
            <div key={title} className="rounded-xl border border-border bg-surface-2/60 p-4 text-sm">
              <p className="mb-1 text-xs text-muted">
                {title} ({frDate(p.from)}
                {p.to !== p.from ? ` → ${frDate(p.to)}` : ""})
              </p>
              <p>
                Température maximale moyenne :{" "}
                {c.avgMaxTemp === null ? (
                  <span className="text-xs text-muted">Donnée manquante</span>
                ) : (
                  `${c.avgMaxTemp.replace(".", ",")} °C`
                )}
              </p>
              <p>
                Jours de pluie (1 mm ou plus) :{" "}
                {c.rainyDays === null ? (
                  <span className="text-xs text-muted">Donnée manquante</span>
                ) : (
                  `${c.rainyDays} sur ${c.knownDays}`
                )}
              </p>
              <p>
                Occupation des hôtels à Paris :{" "}
                {c.months
                  .map(
                    (m) =>
                      `${m.month.slice(5, 7)}/${m.month.slice(0, 4)} ${m.occupancyPct === null ? "Donnée manquante" : `${m.occupancyPct.replace(/\.?0+$/, "").replace(".", ",")} %`}`,
                  )
                  .join(" · ")}
              </p>
            </div>
          );
        })}
      </div>
      {context.sources.length === 0 ? (
        <p className="mt-2 text-xs text-muted">
          Première lecture des données publiques en attente (elle se fait automatiquement chaque matin).
        </p>
      ) : (
        context.sources
          .filter((x) => x.lastError)
          .map((x) => (
            <p key={x.source} className="mt-2 text-xs text-warning">
              {x.source === "insee" ? "INSEE" : "Météo-France"} : dernière lecture en échec ({x.lastError}
              ). Nouvel essai automatique.
            </p>
          ))
      )}
      <p className="mt-2 text-xs text-muted">
        L&apos;INSEE publie l&apos;occupation hôtelière avec environ deux mois de décalage : le mois en cours reste «
        Donnée manquante ».
      </p>
    </Card>
  );
}
