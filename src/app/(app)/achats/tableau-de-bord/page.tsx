import { unpricedShort } from "@/lib/purchasing/unpriced-note";
import { hasPermission } from "@/lib/auth/permissions";
import { LienOuTexte } from "@/components/ui/lien-ou-texte";
import { unitCount } from "@/lib/format/quantite";
import type { Metadata } from "next";
import { AutoForm } from "@/components/purchasing/auto-form";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { Truck } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { purchaseDashboard } from "@/lib/services/purchasing/purchase-dashboard";
import { type D, Money, formatEUR, formatEURRond, type Figure } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, CardTitle, EmptyState, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { FigureCard } from "@/components/finance/figure";
import { previousWeekLabel, type Breakdown } from "@/lib/purchasing/dashboard";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Tableau de bord des achats" };

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const monthLabel = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(2, 4)}`;
const pct = (v: { toFixed: (n: number) => string } | null) =>
  v === null ? "—" : `${v.toFixed(1).replace(".", ",")} %`;
const day = (d: string) => d.split("-").reverse().join("/");
/** Largeur d'une barre en % du plus grand montant (affichage seulement). */
const width = (v: Money, max: Money) =>
  max.isZero() ? 0 : Math.max(2, Number(v.amount.div(max.amount).times(100).toFixed(0)));

/**
 * Tableau de bord des achats (lot Achats 1, porteur 13/12/2026) : ce que le restaurant a dépensé cette semaine et ce mois,
 * comparé à la semaine d'avant et au même mois N-1, où va l'argent (fournisseurs, familles, produits) et sur douze mois.
 * Ouvert à toute personne qui voit les achats (patron, directeur, chef, contrôleur en lecture).
 */
/** Produit passé du fût au litre pendant le mois : les deux ne s'additionnent pas. */
const quantiteRecue = (t: { quantity: D | null; unit: string }) =>
  t.quantity ? unitCount(t.quantity.toDecimalPlaces(2), t.unit) : "Quantité : donnée manquante (unité changée)";

export default async function PurchaseDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const canProduct = hasPermission(s.ctx, "stock.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const d = await purchaseDashboard(s.ctx, scope.establishmentIds, todayParis());
  const maxMonth = d.months.reduce((m, x) => (x.ht && x.ht.compare(m) > 0 ? x.ht : m), Money.zero());
  const monthName = new Date(`${d.periods.month.from}T12:00:00Z`)
    .toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" })
    .replace(/^./, (c) => c.toUpperCase());
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Tableau de bord des achats"
        description="Ce que vous avez reçu et payé à vos fournisseurs, d'après les commandes réceptionnées dans ALTAIR. Estimation de gestion : Pennylane reste la comptabilité officielle."
        actions={
          scope.establishments.length > 1 ? (
            <AutoForm className="flex items-end gap-2" label="Choisir l'établissement">
              <div>
                <label htmlFor="tb-e" className="mb-1 block text-xs text-muted">
                  Établissement
                </label>
                <Select id="tb-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-meta">
                  <option value="all">Tous les établissements</option>
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
              </div>
            </AutoForm>
          ) : undefined
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      {!d.firstReception && (
        <div className="mb-6">
          <Alert tone="info" title="Aucune commande réceptionnée pour le moment">
            Les chiffres apparaissent dès la première réception validée (Réceptions, puis « Valider la réception »).
            Rien n&apos;est inventé : en attendant, chaque montant affiche « Donnée manquante ».
          </Alert>
        </div>
      )}

      {/* Audit ACHATS-005 : la base de calcul reste visible, même quand la description est coupée sur téléphone. */}
      <p
        className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1 text-xs font-medium text-muted"
        data-purchase-basis
      >
        <Truck className="h-3.5 w-3.5" aria-hidden />
        Calculé sur les commandes reçues
      </p>
      <h2 className="sr-only">Chiffres clés</h2>
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4" data-purchase-kpis>
        <FigureCard
          emphasis
          figure={d.week}
          previous={d.previousWeek}
          previousLabel={previousWeekLabel(d.previousWeek.period)}
          previous2={d.weekLastYear}
          previous2Label="N-1"
          lowerIsBetter
        />
        <FigureCard figure={d.month} previous={d.monthLastYear} previousLabel="N-1" lowerIsBetter />
        <FigureCard figure={d.year} previous={d.yearLastYear} previousLabel="N-1" lowerIsBetter />
        <LienIci
          href={`/achats/receptions${scope.selection !== "all" ? `?e=${scope.selection}` : ""}`}
          className="lift flex h-full flex-col rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs"
          data-pending-orders
        >
          <span className="flex items-center gap-2 text-meta font-medium text-muted">
            <Truck className="h-4 w-4" aria-hidden />
            En commande, pas encore reçu
          </span>
          <span className="num mt-2 text-h1 font-bold leading-none tracking-[-0.035em]">{formatEUR(d.pending.ht)}</span>
          <span className="mt-3 text-xs text-muted">
            {d.pending.count
              ? `${d.pending.count} commande${d.pending.count > 1 ? "s" : ""} envoyée${d.pending.count > 1 ? "s" : ""}, montant commandé HT (livraison comprise)`
              : "Aucune commande en attente de livraison"}
          </span>
          {d.pending.unpriced > 0 && (
            <span className="mt-1 text-xs text-warning">{unpricedShort(d.pending.unpriced)}</span>
          )}
          <span className="mt-auto pt-4 text-xs font-medium text-accent">Voir les réceptions</span>
        </LienIci>
      </div>

      <Card className="mb-6">
        <CardTitle hint="HT reçu par mois, marchandises et frais de livraison">Douze derniers mois</CardTitle>
        <div
          className="flex h-48 items-end gap-1.5 sm:gap-2.5"
          role="list"
          aria-label="Achats des douze derniers mois"
          data-months
        >
          {d.months.map((m, i) => (
            <div
              key={m.period.from}
              role="listitem"
              className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
              title={`${day(m.period.from)} → ${day(m.period.to)} : ${m.ht ? formatEUR(m.ht) : "Donnée manquante"}`}
            >
              <span className="num hidden text-xs text-muted sm:block">{m.ht ? formatEURRond(m.ht) : "—"}</span>
              <div
                className={m.ht ? "w-full rounded-t bg-accent" : "w-full rounded-t border border-dashed border-border"}
                style={{ height: m.ht ? `${width(m.ht, maxMonth)}%` : "4px" }}
              />
              {/* Téléphone : un mois sur deux, les noms se chevauchaient. */}
              <span className={cn("text-xs text-muted", i % 2 === 0 && "max-sm:invisible")}>
                {monthLabel(m.period.from)}
              </span>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted">
          Le mois en cours s&apos;arrête à aujourd&apos;hui. Un tiret : ALTAIR ne recevait pas encore vos commandes ce
          mois-là.
        </p>
      </Card>

      <div className="mb-6 grid gap-6 xl:grid-cols-2">
        <Card>
          <CardTitle hint={`${monthName}, HT, livraison comprise`}>Par fournisseur</CardTitle>
          <Bars rows={d.bySupplier} hrefFor={(r) => `/fournisseurs/${r.key}`} empty="Aucune réception ce mois-ci" />
        </Card>
        <Card>
          <CardTitle hint={`${monthName}, HT, marchandises seules`}>Par famille de produits</CardTitle>
          <Bars rows={d.byFamily} empty="Aucune réception ce mois-ci" />
        </Card>
      </div>

      <Card>
        <CardTitle hint={`${monthName}, du plus cher au moins cher`}>Les 10 produits qui coûtent le plus</CardTitle>
        {!d.top.length ? (
          <EmptyState title="Aucune réception ce mois-ci">
            Contrôlez une livraison dans Réceptions : ses produits s&apos;ajoutent ici.
          </EmptyState>
        ) : (
          <>
            {noLastYear(d.top) && <NoLastYear />}
            {/* Téléphone : une ligne par produit, sans défilement de côté. */}
            <ol className="divide-y divide-border sm:hidden" data-top-products-mobile>
              {d.top.map((t, i) => (
                <li key={t.itemId} className="flex items-start gap-3 py-3">
                  <span className="num w-5 shrink-0 text-sm text-muted">{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <LienOuTexte
                      href={canProduct ? `/stocks/produits/${t.itemId}` : null}
                      className="block font-medium hover:text-accent"
                    >
                      {t.name}
                    </LienOuTexte>
                    <span className="block text-xs text-muted">
                      {quantiteRecue(t)} · {t.supplierNames.join(", ")}
                    </span>
                    {!noLastYear(d.top) && <Change previous={t.previous} change={t.change} />}
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="num block font-semibold">{formatEUR(t.ht)}</span>
                    <span className="num block text-xs text-muted">{pct(monthShare(t.ht, d.month))}</span>
                  </span>
                </li>
              ))}
            </ol>
            <div className="hidden overflow-x-auto sm:block">
              <table className={tableClass} data-top-products>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Produit</th>
                    <th>Fournisseur</th>
                    <th className="text-right">Quantité reçue</th>
                    <th className="text-right">HT</th>
                    <th className="text-right">Part du mois</th>
                    {!noLastYear(d.top) && <th className="text-right">N-1</th>}
                  </tr>
                </thead>
                <tbody>
                  {d.top.map((t, i) => (
                    <tr key={t.itemId}>
                      <td className="num text-muted">{i + 1}</td>
                      <td>
                        <LienOuTexte
                          href={canProduct ? `/stocks/produits/${t.itemId}` : null}
                          className="font-medium hover:text-accent"
                        >
                          {t.name}
                        </LienOuTexte>
                      </td>
                      <td className="text-sm text-muted">{t.supplierNames.join(", ")}</td>
                      <td className="num text-right">{quantiteRecue(t)}</td>
                      <td className="num text-right">{formatEUR(t.ht)}</td>
                      <td className="num text-right text-muted">{pct(monthShare(t.ht, d.month))}</td>
                      {!noLastYear(d.top) && (
                        <td className="text-right">
                          <Change previous={t.previous} change={t.change} compact />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </>
  );
}

function monthShare(v: Money, month: Figure) {
  if (month.value === null) return null;
  const total = Money.of(month.value);
  return total.isZero() ? null : v.amount.div(total.amount).times(100).toDecimalPlaces(1);
}

function Bars({ rows, hrefFor, empty }: { rows: Breakdown[]; hrefFor?: (r: Breakdown) => string; empty: string }) {
  if (!rows.length)
    return <EmptyState title={empty}>Contrôlez une livraison dans Réceptions : elle s&apos;ajoute ici.</EmptyState>;
  const max = rows[0]!.ht;
  const sansN1 = noLastYear(rows);
  return (
    <>
      {sansN1 && <NoLastYear />}
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.key}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              {hrefFor ? (
                <Link
                  href={hrefFor(r)}
                  className="min-w-0 truncate font-medium hover:text-accent pointer-coarse:-my-3 pointer-coarse:py-3"
                >
                  {r.label}
                </Link>
              ) : (
                <span className="min-w-0 truncate font-medium">{r.label}</span>
              )}
              <span className="num shrink-0">
                {formatEUR(r.ht)} <span className="text-xs text-muted">· {pct(r.share)}</span>
              </span>
            </div>
            {!sansN1 && <Change previous={r.previous} change={r.change} />}
            <div className="mt-1 h-2 rounded-full bg-surface-2">
              <div className="h-2 rounded-full bg-accent" style={{ width: `${width(r.ht, max)}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Aucune ligne n'a de montant un an avant : on le dit une fois au-dessus de la liste, pas sur chaque ligne (C03-247). */
const noLastYear = (rows: { previous?: Money | null }[]) => rows.length > 1 && rows.every((r) => r.previous === null);

function NoLastYear() {
  return (
    <p className="mb-3 text-xs text-muted" data-n1>
      N-1 : Donnée manquante, aucun achat connu sur la même période un an avant.
    </p>
  );
}

/** « N-1 : 812,00 € · +12,4 % » : une hausse d'achat en rouge, une baisse en vert ; sans N-1 couvert, « Donnée manquante ». */
function Change({
  previous,
  change,
  compact = false,
}: {
  previous?: Money | null;
  change?: { isZero: () => boolean; isPositive: () => boolean; toFixed: (n: number) => string } | null;
  compact?: boolean;
}) {
  if (previous === undefined) return null;
  const tone = !change || change.isZero() ? "text-muted" : change.isPositive() ? "text-danger" : "text-success";
  const pctText = change
    ? `${change.isPositive() && !change.isZero() ? "+" : ""}${change.toFixed(1).replace(".", ",").replace(/^-/, "−")} %`
    : null;
  if (compact)
    return (
      <span className="num whitespace-nowrap text-xs" data-n1>
        {previous === null ? (
          <span data-manque="Aucun achat connu sur la même période un an avant." className="text-muted">
            Donnée manquante
          </span>
        ) : (
          <>
            {formatEUR(previous)}
            {pctText && <span className={`ml-1 font-semibold ${tone}`}>{pctText}</span>}
          </>
        )}
      </span>
    );
  return (
    <span className="num mt-0.5 block text-xs text-muted" data-n1>
      N-1 : {previous === null ? "Donnée manquante" : formatEUR(previous)}
      {pctText && <span className={`ml-1 font-semibold ${tone}`}>{pctText}</span>}
    </span>
  );
}
