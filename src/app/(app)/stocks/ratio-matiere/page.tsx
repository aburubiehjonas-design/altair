import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { pluriel } from "@/lib/format/pluriel";
import { formatEUR, valuationLabel, type Money } from "@/lib/finance";
import { foodCostReport } from "@/lib/services/purchasing/food-cost";
import { comparableEstablishment, validatedInventories } from "@/lib/services/purchasing/theoretical-stock";
import { StockError } from "@/lib/services/purchasing/stock";
import { inventoryGroupLabel } from "@/lib/stock/inventory-groups";
import { Alert, Card, CardTitle, EmptyState, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Ratio matière" };
const day = (d: string) => d.split("-").reverse().join("/");
const missing = <span className="text-xs text-muted">Donnée manquante</span>;
const eur = (m: Money | null) => (m === null ? missing : formatEUR(m));

/**
 * Ratio matière (v0.393, lot 4 Achats) : pour le patron, le directeur d'exploitation et le contrôleur de gestion.
 * Entre deux inventaires validés : valeur du stock (par zone), consommation réelle, théorique, écart, ratio sur le CA HT.
 */
export default async function FoodCostPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("stock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.auto
    ? await comparableEstablishment(
        s.ctx,
        scope.establishments.map((e) => e.id),
      )
    : scope.establishmentIds[0];
  const header = <ModuleHeader title="Ratio matière" back="/stocks/inventaires" />;
  if (!est)
    return (
      <>
        {header}
        <EmptyState title="Aucun établissement accessible" />
      </>
    );
  const invs = await validatedInventories(s.ctx, est);
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const closing = invs.find((i) => i.id === one("fin")) ?? invs[0];
  const openingCandidates = invs.filter((i) => closing && i.countDate < closing.countDate);
  const opening = openingCandidates.find((i) => i.id === one("debut")) ?? openingCandidates[0];
  const form = (
    <form
      method="get"
      className="mb-6 flex flex-wrap items-end gap-2 max-sm:grid max-sm:grid-cols-2"
      aria-label="Choisir la période"
    >
      {scope.establishments.length > 1 && (
        <div className="max-sm:col-span-2">
          <label htmlFor="r-e" className="mb-1.5 block text-meta font-medium text-fg">
            Établissement
          </label>
          <Select id="r-e" name="e" defaultValue={est} className="h-11 text-meta lg:h-9">
            {scope.establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
      )}
      {scope.establishments.length <= 1 && <input type="hidden" name="e" value={est} />}
      <div>
        <label htmlFor="r-a" className="mb-1.5 block text-meta font-medium text-fg">
          Inventaire de début
        </label>
        <Select id="r-a" name="debut" defaultValue={opening?.id} className="h-11 text-meta lg:h-9">
          {invs.map((i) => (
            <option key={i.id} value={i.id}>
              {day(i.countDate)}
              {i.label ? ` · ${i.label}` : ""}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="r-b" className="mb-1.5 block text-meta font-medium text-fg">
          Inventaire de fin
        </label>
        <Select id="r-b" name="fin" defaultValue={closing?.id} className="h-11 text-meta lg:h-9">
          {invs.map((i) => (
            <option key={i.id} value={i.id}>
              {day(i.countDate)}
              {i.label ? ` · ${i.label}` : ""}
            </option>
          ))}
        </Select>
      </div>
      <button className={buttonClass("secondary", "sm") + " h-11 lg:h-9"}>Calculer</button>
    </form>
  );
  if (!closing || !opening) {
    return (
      <>
        {header}
        {invs.length >= 2 ? (
          form
        ) : (
          <div className="mb-4 flex">
            <EstablishmentPicker action="/stocks/ratio-matiere" establishments={scope.establishments} selected={est} />
          </div>
        )}
        <Card>
          <EmptyState
            title="Il faut deux inventaires validés"
            action={
              <LienIci href="/stocks/inventaires" className={buttonClass("primary", "sm")}>
                Faire un inventaire
              </LienIci>
            }
          >
            Un en fin de mois, un le mois suivant.
          </EmptyState>
        </Card>
      </>
    );
  }
  let r: Awaited<ReturnType<typeof foodCostReport>>;
  try {
    r = await foodCostReport(s.ctx, opening.id, closing.id);
  } catch (e) {
    if (e instanceof StockError)
      return (
        <>
          {header}
          {form}
          <Alert tone="warning" title={e.message} />
        </>
      );
    throw e;
  }
  const f = r.figures;
  const gapHref = `/stocks/ecarts?e=${est}&debut=${opening.id}&fin=${closing.id}`;
  return (
    <>
      {header}
      {form}
      <p className="mb-4 text-sm text-muted" data-foodcost-period>
        Du {day(r.gap.opening.countDate)} au {day(r.gap.closing.countDate)} · {pluriel(r.gap.periodDays, "jour")} ·
        valorisation : {valuationLabel(r.gap.method)}
      </p>
      {!r.canSeeSales && (
        <div className="mb-4">
          <Alert tone="info" title="Ratio visible par la direction (chiffre d'affaires)." />
        </div>
      )}
      {r.sales && r.sales.amountHt === null && (
        <div className="mb-4">
          <Alert tone="warning" title="Chiffre d'affaires : Donnée manquante">
            Caisse (Cashpad) pas encore branchée.
          </Alert>
        </div>
      )}
      <h2 className="sr-only">Chiffres clés</h2>
      <div className="mb-6 grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-3" data-foodcost-figures>
        <FigureCard compact figure={f.actualRatio} emphasis lowerIsBetter />
        <FigureCard compact figure={f.theoreticalRatio} lowerIsBetter />
        <FigureCard compact figure={f.gapPts} lowerIsBetter />
        {f.revenue && <FigureCard compact figure={f.revenue} />}
        <FigureCard compact figure={f.actual} lowerIsBetter />
        <FigureCard compact figure={f.lost} lowerIsBetter />
      </div>

      <Card className="mb-6">
        <CardTitle>Du stock à la consommation</CardTitle>
        <div className="overflow-x-auto">
          <table className={`${tableClass} ${PHONE_CARDS}`} data-foodcost-groups>
            <thead>
              <tr>
                <th>Groupe</th>
                <th className="text-right">Stock début</th>
                <th className="text-right">+ Entrées</th>
                <th className="text-right">− Stock fin</th>
                <th className="text-right">= Réel</th>
                <th className="text-right">dont pertes</th>
                <th className="text-right">Théorique</th>
                <th className="text-right">Écart inexpliqué</th>
              </tr>
            </thead>
            <tbody>
              {r.figures.groups.map((g) => (
                <tr
                  key={g.group}
                  data-group={g.group}
                  className={g.group === "solide_non_alimentaire" ? "text-muted" : undefined}
                >
                  <td className="font-medium">
                    {inventoryGroupLabel(g.group)}
                    {g.group === "solide_non_alimentaire" && (
                      <span className="block text-xs font-normal">hors ratio matière</span>
                    )}
                  </td>
                  <td data-label="Stock début" className="num text-right">
                    {g.opening.n ? eur(g.opening.value) : "—"}
                  </td>
                  <td data-label="+ Entrées" className="num text-right">
                    {g.purchased.n ? eur(g.purchased.value) : "—"}
                  </td>
                  <td data-label="− Stock fin" className="num text-right">
                    {g.closing.n ? eur(g.closing.value) : "—"}
                  </td>
                  <td data-label="= Réel" className="num text-right font-semibold">
                    {g.actual.n ? eur(g.actual.value) : "—"}
                  </td>
                  <td data-label="dont pertes" className="num text-right">
                    {g.lost.n ? eur(g.lost.value) : "—"}
                  </td>
                  <td data-label="Théorique" className="num text-right">
                    <div className="min-w-0 max-md:text-right">
                      {g.theoretical.n ? (
                        eur(g.theoretical.value)
                      ) : (
                        <span className="text-xs text-muted">aucune fiche</span>
                      )}
                    </div>
                  </td>
                  <td data-label="Écart inexpliqué" className="num text-right">
                    {g.unexplained.n ? eur(g.unexplained.value) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <MotsDuTableau
          mots={{
            "= Réel": "Ce que vous avez vraiment consommé, en euros : stock du début + entrées − stock de la fin.",
            "dont pertes": "La part de cette consommation déclarée jetée, cassée ou perdue.",
            Théorique: "Ce que vos ventes auraient dû consommer, d'après vos fiches techniques.",
            "Écart inexpliqué":
              "Ce qui a été consommé sans vente ni perte déclarée. C'est l'argent à chercher en premier.",
          }}
        />
        <p className="mt-3 text-xs text-muted">
          Réel = début + entrées − fin, au coût de l&apos;inventaire de fin. Estimation de gestion, Pennylane reste la
          comptabilité officielle.
        </p>
      </Card>

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        {(
          [
            ["Stock au début", r.stock.opening, r.gap.opening.countDate],
            ["Stock à la fin", r.stock.closing, r.gap.closing.countDate],
          ] as const
        ).map(([title, st, d]) => (
          <Card key={title}>
            <CardTitle
              hint={day(d)}
              action={
                <span className="num text-lead font-bold">
                  {st.value ? `${formatEUR(st.value)} HT` : "Donnée manquante"}
                </span>
              }
            >
              {title}
            </CardTitle>
            {!st.zones.length ? (
              <p className="text-sm text-muted">Aucune ligne.</p>
            ) : (
              <ul className="divide-y divide-border/70" data-zone-totals>
                {st.zones.map((z) => (
                  <li
                    key={z.zone}
                    className="flex items-baseline justify-between gap-3 py-2 text-sm"
                    data-zone={z.zone}
                  >
                    <span>
                      {z.zone}{" "}
                      <span className="text-xs text-muted">
                        · {z.lines} produit{z.lines > 1 ? "s" : ""}
                        {z.missing ? `, ${z.missing} sans prix` : ""}
                      </span>
                    </span>
                    <span className="num font-semibold">{z.value ? formatEUR(z.value) : "Donnée manquante"}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ))}
      </div>

      <Card>
        <CardTitle
          action={
            <Link href={gapHref} className="text-sm text-accent hover:underline">
              Tous les produits
            </Link>
          }
        >
          Où part la marge
        </CardTitle>
        {!r.topGaps.length ? (
          <p className="text-sm text-muted">
            {r.gap.figures.theoretical.value === null ? "Aucune vente reliée à une fiche technique." : "Aucun écart."}
          </p>
        ) : (
          <ul className="divide-y divide-border/70" data-top-gaps>
            {r.topGaps.map((g) => {
              const over = g.unexplained!.gt(0);
              return (
                <li key={g.item.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{g.item.name}</span>
                    <span className="block text-xs text-muted">
                      Réel {unitCount(g.actual, g.item.unit)} · théorique{" "}
                      {g.theoretical === null ? "inconnu" : unitCount(g.theoretical, g.item.unit)} · pertes{" "}
                      {unitCount(g.lost, g.item.unit)}
                    </span>
                  </span>
                  <span className={`num font-semibold ${over ? "text-danger" : "text-info"}`}>
                    {over ? "+" : "−"}
                    {unitCount(g.unexplained!.abs(), g.item.unit)} ·{" "}
                    {g.values.unexplained ? formatEUR(g.values.unexplained) : "Donnée manquante"}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted">Rouge : plus consommé que prévu. Bleu : moins.</p>
      </Card>
    </>
  );
}
