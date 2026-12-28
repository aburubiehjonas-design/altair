import { StagedRows } from "@/components/ui/staged-rows";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { pluriel } from "@/lib/format/pluriel";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { priceRiseAlerts } from "@/lib/services/purchasing/price-rise-alerts";
import { fmtThreshold, formatEUR, formatUnitPrice, type D, type Money } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { ChangeBadge } from "@/components/purchases/change-badge";
import { NegotiationDraft } from "@/components/purchases/negotiation-draft";
import { FigureInline } from "@/components/finance/figure";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Hausses de prix" };
const day = (d: string) => (d ? d.split("-").reverse().join("/") : "date inconnue");
const pct = (d: D | null) => (d === null ? "—" : `${d.toFixed(1).replace(".", ",")} %`);
const eur = (m: Money | null) => (m === null ? "—" : formatEUR(m));
const SOURCE: Record<string, string> = {
  facture: "facture",
  reception: "réception",
  catalogue: "mercuriale",
  pennylane: "facture Pennylane",
};

export default async function PriceRiseAlertsPage() {
  const s = await requirePage("purchases.view");
  const { alerts, control, total } = await priceRiseAlerts(s.ctx, todayParis());
  const threshold = control.riseThresholdPct;
  const dishes = new Set(alerts.flatMap((a) => (a.recipes ?? []).filter((r) => r.isDish).map((r) => r.id)));
  // Sans le droit « Fiches techniques », rien n'a été cherché : « 0 plat touché » était faux (CMD-364).
  const dishesKnown = alerts.some((a) => a.recipes !== null);
  const withCheaper = alerts.filter((a) => a.cheaper).length;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Hausses de prix"
        description={
          <>
            Plus de {fmtThreshold(threshold)} % en {control.riseWindowDays} jours (
            <LienIci href="/achats/reglages" className="underline">
              régler
            </LienIci>
            ). Estimations, pas de la comptabilité.
          </>
        }
        actions={
          <Link href="/achats/prix" className="text-sm text-muted hover:text-fg">
            ← Historique des prix
          </Link>
        }
      />

      {alerts.length > 0 && (
        <Card className="mb-6">
          <dl className="grid grid-cols-3 gap-3 text-center sm:text-left">
            <div>
              <dt className="text-xs font-semibold text-muted">Surcoût / an</dt>
              <dd className="mt-1 text-xl font-semibold sm:text-2xl" data-rise-total>
                <FigureInline figure={total} prefix="+" />
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-muted">Produits</dt>
              <dd className="num mt-1 text-xl font-semibold sm:text-2xl" data-rise-count>
                {alerts.length}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-muted">Plats touchés</dt>
              <dd className="num mt-1 text-xl font-semibold sm:text-2xl" data-rise-dishes>
                {dishesKnown ? dishes.size : <span className="block text-sm text-muted">Non accessible</span>}
              </dd>
              {withCheaper > 0 && (
                <dd className="text-xs text-muted">{pluriel(withCheaper, "moins cher", "moins chers")} ailleurs</dd>
              )}
            </div>
          </dl>
        </Card>
      )}

      {!alerts.length ? (
        <Card>
          <EmptyState title="Aucune hausse">
            Aucun produit n&apos;a dépassé votre seuil sur ces jours. ALTAIR continue de surveiller à chaque nouvelle
            facture.
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-4">
          <StagedRows
            first={10}
            rows={alerts.map(({ row, recipes, cheaper, previousSupplier, draft }) => {
              const m = row.measure;
              return (
                <Card
                  key={row.item.id}
                  id={`hausse-${row.item.id}`}
                  className="scroll-mt-20"
                  data-rise-alert={row.item.name}
                >
                  <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
                        <Link href={`/achats/prix/${row.item.id}`} className="hover:text-accent">
                          {row.item.name}
                        </Link>{" "}
                        <ChangeBadge pct={m.pct?.toFixed(1) ?? null} thresholdPct={threshold} />
                      </h2>
                      <p className="mt-1 text-sm text-muted">
                        <span className="num">{formatUnitPrice(m.reference!.price)}</span> →{" "}
                        <span className="num font-semibold text-fg">{formatUnitPrice(m.current!.price)}</span> HT /{" "}
                        {row.item.unit} · du {day(m.reference!.date)} au {day(m.current!.date)} · {m.current!.supplier}{" "}
                        ({SOURCE[m.current!.source] ?? m.current!.source})
                      </p>
                      {previousSupplier && (
                        <p className="mt-1 text-sm" data-supplier-changed>
                          Changement de fournisseur : vous l&apos;achetiez chez {previousSupplier}.
                        </p>
                      )}
                    </div>
                    <div className="sm:text-right">
                      <p className="text-xs text-muted">Surcoût / an</p>
                      <p className="text-lg font-semibold">
                        <FigureInline figure={row.impact} prefix="+" />
                      </p>
                    </div>
                  </div>

                  <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
                    <div>
                      <h3 className="mb-2 text-sm font-semibold">Plats touchés</h3>
                      {recipes === null ? (
                        <p className="text-sm text-muted">Fiches non accessibles.</p>
                      ) : !recipes.length ? (
                        <p className="text-sm text-muted">Aucune fiche.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className={`${tableClass} ${PHONE_CARDS}`}>
                            <thead>
                              <tr>
                                <th>Fiche</th>
                                <th className="text-right">Coût / portion</th>
                                <th className="text-right">Marge HT / portion</th>
                                <th className="text-right">Coût matière</th>
                              </tr>
                            </thead>
                            <tbody>
                              {recipes.map((r) => (
                                <tr key={r.id} data-rise-recipe={r.name}>
                                  <td>
                                    <Link href={`/menus/${r.id}`} className="font-medium hover:text-accent">
                                      {r.name}
                                    </Link>{" "}
                                    {r.isDish ? (
                                      <Badge tone="neutral">Plat</Badge>
                                    ) : (
                                      <Badge tone="neutral">Préparation</Badge>
                                    )}
                                  </td>
                                  <td data-label="Coût / portion" className="num text-right whitespace-nowrap">
                                    <div className="min-w-0 max-md:text-right">
                                      {eur(r.impact.costBefore)} → {eur(r.impact.costAfter)}
                                      <br />
                                      <span className="text-xs text-danger">+{eur(r.impact.extraPerPortion)}</span>
                                    </div>
                                  </td>
                                  <td data-label="Marge HT / portion" className="num text-right whitespace-nowrap">
                                    <div className="min-w-0 max-md:text-right">
                                      {r.impact.marginBefore ? (
                                        <>
                                          {eur(r.impact.marginBefore)} →{" "}
                                          <span className="font-semibold">{eur(r.impact.marginAfter)}</span>
                                        </>
                                      ) : (
                                        <span className="text-xs text-muted">Sans prix de vente</span>
                                      )}
                                    </div>
                                  </td>
                                  <td data-label="Coût matière" className="num text-right whitespace-nowrap">
                                    <div className="min-w-0 max-md:text-right">
                                      {r.impact.foodCostBefore ? (
                                        <>
                                          {pct(r.impact.foodCostBefore)} → {pct(r.impact.foodCostAfter)}
                                        </>
                                      ) : (
                                        "—"
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                    <div className="space-y-3">
                      <div>
                        <h3 className="mb-2 text-sm font-semibold">Fournisseur moins cher</h3>
                        {cheaper ? (
                          <p className="text-sm" data-rise-cheaper={cheaper.supplierName}>
                            <span className="font-semibold">{cheaper.supplierName}</span>
                            {cheaper.label ? ` (${cheaper.label})` : ""} :{" "}
                            <span className="num">{formatUnitPrice(cheaper.normalized)}</span> HT {cheaper.baseLabel} (
                            <span className="num text-success">{pct(cheaper.gapPct)}</span>)
                            <br />
                            <span className="text-muted">Économie / an : </span>
                            <FigureInline figure={cheaper.saving} />
                          </p>
                        ) : (
                          <p className="text-sm text-muted">Aucun connu.</p>
                        )}
                      </div>
                      <div>
                        <h3 className="mb-2 text-sm font-semibold">Négocier</h3>
                        <NegotiationDraft
                          to={draft.to}
                          subject={draft.subject}
                          text={draft.text}
                          supplierName={draft.supplierName}
                        />
                      </div>
                    </div>
                  </div>
                </Card>
              );
            })}
          />
        </div>
      )}
    </>
  );
}
