import { unitCount } from "@/lib/format/quantite";
import { PHONE_CARDS, PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { priceHistory } from "@/lib/services/purchasing/purchases-analyse";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { organizationPriceRises } from "@/lib/services/purchasing/price-rises";
import {
  offerComparison,
  offerPriceHistory,
  PRICE_KIND_LABELS,
  type PriceKind,
} from "@/lib/services/purchasing/supplier-offers";
import { D, fmtThreshold, formatUnitPrice, type RisePoint } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import {
  Badge,
  buttonClass,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  tableClass,
} from "@/components/ui/primitives";
import { PriceCurve } from "@/components/purchases/price-curve";
import { ChangeBadge } from "@/components/purchases/change-badge";
import { FigureCard } from "@/components/finance/figure";
import { ActionForm } from "@/components/ui/action-form";
import { archiveOfferAction, saveOfferAction } from "../../actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Prix d'un article" };
const day = (d: string) => d.split("-").reverse().join("/");

const src = (x: string) =>
  x === "catalogue"
    ? "mercuriale ou prix catalogue"
    : x === "reception"
      ? "réception"
      : x === "pennylane"
        ? "facture Pennylane"
        : x;

/** Un prix clé : montant, puis sa date et sa source ; inconnu : « Donnée manquante ». */
function PriceFact({
  label,
  point,
  unit,
  big,
}: {
  label: string;
  point: RisePoint | null;
  unit: string;
  big?: boolean;
}) {
  return (
    <div>
      <dt className="text-meta text-muted">{label}</dt>
      {point ? (
        <dd className="mt-0.5">
          <span className={big ? "num text-h2 font-bold leading-tight" : "num font-semibold"}>
            {formatUnitPrice(point.price)}
          </span>{" "}
          <span className="text-xs text-muted">/ {unit}</span>
          <span className="block text-xs text-muted">
            {day(point.date || "")} · {src(point.source)}
          </span>
        </dd>
      ) : (
        <dd className="mt-0.5 text-sm">Donnée manquante</dd>
      )}
    </div>
  );
}

export default async function ItemPricePage({ params }: { params: Promise<{ itemId: string }> }) {
  const s = await requirePage("purchases.view");
  const { itemId } = await params;
  const central = isCentralPurchasing(s.user);
  const h = await priceHistory(s.ctx, itemId);
  if (!h) notFound();
  const pts = h.points;
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const canDelete = canManage && (await coversAllEstablishments(s.ctx));
  const [rises, cmp, suppliers] = await Promise.all([
    organizationPriceRises(s.ctx, todayParis(), { itemIds: [itemId] }),
    offerComparison(s.ctx, itemId),
    canManage ? listSuppliers(s.ctx) : Promise.resolve([]),
  ]);
  const history = await offerPriceHistory(s.ctx, cmp?.rows.map((r) => r.offer.offer.id) ?? []);
  const SOURCE: Record<string, string> = { manual: "saisie", import: "mercuriale", migration: "reprise" };
  const threshold = rises.control.riseThresholdPct;
  const rise = rises.byItem.get(itemId) ?? null;
  return (
    <>
      <PageHeader
        eyebrow="Historique des prix"
        title={`${h.item.name} (${h.item.unit})`}
        description="Chaque point est un prix payé : livraison reçue, facture saisie ou facture Pennylane (avoirs exclus)."
        actions={
          <div className="flex items-center gap-3">
            <Link href={`/stocks/produits/${itemId}`} className={buttonClass("secondary", "sm")}>
              Fiche produit
            </Link>
            <Link href="/achats/prix" className="text-sm text-muted hover:text-fg max-sm:hidden">
              ← Tous les articles
            </Link>
          </div>
        }
      />
      <div className="mb-6 grid gap-4 lg:grid-cols-[2fr_1fr]">
        <Card>
          <CardTitle
            hint={`Prix comparés sur ${rises.control.riseWindowDays} jours, seuil ${fmtThreshold(threshold)} % (réglage de l'organisation)`}
          >
            Hausse et impact annuel
          </CardTitle>
          {!rise ? (
            <p className="text-sm text-muted">Hausse : Donnée manquante (aucun prix connu).</p>
          ) : (
            <div data-rise>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-5">
                <PriceFact label="Dernier prix" point={rise.measure.current} unit={h.item.unit} big />
                <div>
                  <dt className="text-meta text-muted">Hausse</dt>
                  <dd className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {rise.measure.pct ? (
                      <ChangeBadge pct={rise.measure.pct.toFixed(1)} thresholdPct={threshold} />
                    ) : (
                      <span className="text-sm text-muted" title={rise.measure.method}>
                        Donnée manquante
                      </span>
                    )}
                    {rise.alert && <Badge tone="danger">alerte</Badge>}
                  </dd>
                </div>
                <PriceFact
                  label={rise.measure.referenceInsideWindow ? "Premier prix de la période" : "Prix de référence"}
                  point={rise.measure.reference}
                  unit={h.item.unit}
                />
                <div>
                  <dt className="text-meta text-muted">Acheté sur 12 mois</dt>
                  <dd className="num mt-0.5 font-semibold">{unitCount(rise.quantity12m, h.item.unit)}</dd>
                </div>
              </dl>
              <details className="mt-4 border-t border-border pt-3 text-xs text-muted">
                <summary className="cursor-pointer font-medium text-accent">Comment c&apos;est calculé</summary>
                <p className="mt-2">{rise.measure.method}</p>
                <p className="mt-1">
                  Acheté sur 12 mois : factures hors commande et réceptions, avoirs déduits, sans les transferts.
                </p>
              </details>
            </div>
          )}
        </Card>
        {rise && <FigureCard figure={rise.impact} />}
      </div>
      {/* Sans aucun achat, « Relevés » le dit déjà en bas de page. */}
      {pts.length > 0 && (
        <Card className="mb-6">
          <CardTitle
            hint={
              pts.length
                ? `${pluriel(pts.length, "achat")} du ${day(pts[0]!.date)} au ${day(pts.at(-1)!.date)}`
                : undefined
            }
          >
            Évolution du prix unitaire HT
          </CardTitle>
          {pts.length < 2 ? (
            <p className="text-sm text-muted">Au moins deux achats sont nécessaires pour tracer une évolution.</p>
          ) : (
            <PriceCurve points={pts} unit={h.item.unit} />
          )}
        </Card>
      )}
      <Card className="mb-6">
        <CardTitle hint={cmp ? `Comparaison ${cmp.base.label} · estimation de gestion` : undefined}>
          Offres fournisseurs
        </CardTitle>
        {!cmp || !cmp.rows.length ? (
          <p className="mb-3 text-sm text-muted">
            Aucune offre enregistrée. Une mercuriale importée crée l&apos;offre du fournisseur ; vous pouvez aussi en
            saisir une.
          </p>
        ) : (
          <div className="mb-4 overflow-x-auto">
            <table className={`${tableClass} ${PHONE_CARDS}`} data-offers>
              <thead>
                <tr>
                  <th>Fournisseur</th>
                  <th>Référence</th>
                  <th className="text-right">Prix HT</th>
                  <th className="text-right">Contenu</th>
                  <th className="text-right">Prix {cmp.base.label}</th>
                  <th className="text-right">Écart</th>
                  <th>Date</th>
                  {canDelete && (
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {cmp.rows.map((r) => (
                  <tr key={r.offer.offer.id}>
                    <td>
                      {r.offer.supplierName}
                      {r.offer.excluded && (
                        <Badge
                          tone="neutral"
                          className="ml-1"
                          title="Non commandable : ne compte pas comme meilleure offre"
                        >
                          {r.offer.excluded}
                        </Badge>
                      )}
                      {r.offer.offer.label && <p className="text-xs text-muted">{r.offer.offer.label}</p>}
                    </td>
                    <td className={`text-xs ${vide(!r.offer.offer.supplierRef)}`} data-label="Référence">
                      {r.offer.offer.supplierRef ?? "—"}
                    </td>
                    <td className="num text-right whitespace-nowrap" data-label="Prix HT">
                      {formatUnitPrice(r.offer.offer.priceHt)}
                    </td>
                    <td className="num text-right whitespace-nowrap" data-label="Contenu">
                      {unitCount(r.offer.offer.contentQuantity, r.offer.offer.contentUnit)}
                    </td>
                    <td className="num text-right" data-label={`Prix ${cmp.base.label}`}>
                      {r.normalized ? (
                        <>
                          {formatUnitPrice(r.normalized)} {r.best && <Badge tone="success">meilleure offre</Badge>}
                        </>
                      ) : (
                        <span className="text-xs text-warning" title={r.reason ?? undefined}>
                          Donnée manquante ({r.reason})
                        </span>
                      )}
                    </td>
                    <td className="num text-right whitespace-nowrap" data-label="Écart">
                      {r.gapPct === null
                        ? "—"
                        : r.gapPct.isZero()
                          ? "0 %"
                          : `${r.gapPct.gt(0) ? "+" : ""}${r.gapPct.toString().replace(".", ",").replace(/^-/, "−")} %`}
                    </td>
                    <td className="num text-xs" data-label="Date">
                      {r.offer.offer.priceDate ? day(r.offer.offer.priceDate) : "—"}
                      {(history.get(r.offer.offer.id)?.length ?? 0) > 1 && (
                        <details className="mt-1" data-offer-history>
                          <summary className="cursor-pointer text-muted">
                            Historique ({history.get(r.offer.offer.id)!.length})
                          </summary>
                          <ul className="mt-1 space-y-0.5">
                            {history
                              .get(r.offer.offer.id)!
                              .slice(0, 12)
                              .map((p, i, all) => {
                                const prev = all[i + 1];
                                const same =
                                  prev &&
                                  prev.contentUnit === p.contentUnit &&
                                  new D(prev.contentQuantity).eq(p.contentQuantity) &&
                                  !new D(prev.priceHt).isZero();
                                const pct = same
                                  ? new D(p.priceHt)
                                      .minus(prev.priceHt)
                                      .div(prev.priceHt)
                                      .times(100)
                                      .toDecimalPlaces(1, D.ROUND_HALF_UP)
                                  : null;
                                return (
                                  <li key={p.id}>
                                    {day(p.effectiveDate)} : {formatUnitPrice(p.priceHt)} /{" "}
                                    {unitCount(p.contentQuantity, p.contentUnit)}{" "}
                                    <span className="text-muted">
                                      ({SOURCE[p.source] ?? p.source}
                                      {p.priceKind
                                        ? ` · ${PRICE_KIND_LABELS[p.priceKind as PriceKind] ?? p.priceKind}`
                                        : ""}
                                      {p.reason ? ` · ${p.reason}` : ""})
                                    </span>
                                    {pct && !pct.isZero() && (
                                      <span className={pct.gt(0) ? "ml-1 text-danger" : "ml-1 text-success"}>
                                        {pct.gt(0) ? "+" : "−"}
                                        {pct.abs().toString().replace(".", ",")} %
                                      </span>
                                    )}
                                  </li>
                                );
                              })}
                          </ul>
                        </details>
                      )}
                    </td>
                    {canDelete && (
                      <td>
                        <ActionForm
                          action={archiveOfferAction}
                          submit="Archiver"
                          hidden={{ id: r.offer.offer.id }}
                          buttonClass="text-xs text-muted underline hover:text-fg"
                          confirm="Archiver cette offre ? Le produit ne sera plus proposé chez ce fournisseur dans Commandes ; les commandes passées restent intactes."
                          className="space-y-0"
                        />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted">
              Dernier prix payé :{" "}
              {cmp.lastPaid ? (
                <>
                  {formatUnitPrice(cmp.lastPaid.price)} / {h.item.unit} ({cmp.lastPaid.supplier},{" "}
                  {day(cmp.lastPaid.date)}) ={" "}
                  {cmp.lastPaid.normalized
                    ? `${formatUnitPrice(cmp.lastPaid.normalized)} ${cmp.base.label}`
                    : "Donnée manquante (unité incompatible)"}
                </>
              ) : (
                "Donnée manquante"
              )}
            </p>
            <div className="mt-3 max-w-sm">
              <FigureCard figure={cmp.saving} />
            </div>
          </div>
        )}
        {canManage && (
          <details className="rounded-xl border border-border bg-surface-2/60 p-4">
            <summary className="cursor-pointer text-sm font-medium text-accent">
              <span aria-hidden className="mr-1.5">
                +
              </span>
              Ajouter une offre
            </summary>
            <ActionForm
              action={saveOfferAction}
              submit="Enregistrer l'offre"
              reset
              hidden={{ itemId }}
              className="mt-3"
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <Label htmlFor="of-sup" required>
                    Fournisseur
                  </Label>
                  <Select id="of-sup" name="supplierId" required defaultValue="">
                    <option value="" disabled>
                      Choisir…
                    </option>
                    {suppliers.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="of-ref">Référence fournisseur</Label>
                  <Input id="of-ref" name="supplierRef" />
                </div>
                <div>
                  <Label htmlFor="of-label">Libellé</Label>
                  <Input id="of-label" name="label" placeholder="ex. colis de 5 kg" />
                </div>
                <div>
                  <Label htmlFor="of-price" required>
                    Prix HT de l&apos;offre (€)
                  </Label>
                  <Input id="of-price" name="priceHt" inputMode="decimal" required />
                </div>
                <div>
                  <Label
                    htmlFor="of-qty"
                    required
                    aide="La quantité achetée à ce prix. Pour un sac de 25 kg, écrivez 25 puis choisissez kg."
                  >
                    Quantité pour ce prix
                  </Label>
                  <Input id="of-qty" name="contentQuantity" inputMode="decimal" defaultValue="1" required />
                </div>
                <div>
                  <Label htmlFor="of-unit" required aide="L'unité de cette quantité : kilo, litre ou pièce.">
                    Unité
                  </Label>
                  <Select id="of-unit" name="contentUnit" defaultValue={h.item.unit}>
                    {PURCHASE_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
            </ActionForm>
          </details>
        )}
      </Card>
      <Card>
        <CardTitle>Relevés</CardTitle>
        {!pts.length ? (
          <EmptyState title="Aucun achat de cet article">
            Son prix apparaîtra ici dès la première facture ou réception qui le contient.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className={`${tableClass} ${PHONE_CARDS_TROIS}`}>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Fournisseur</th>
                  <th>Pièce</th>
                  <th className="text-right">Prix unitaire HT</th>
                  <th className="text-right">Variation</th>
                </tr>
              </thead>
              <tbody>
                {[...pts].reverse().map((p, i) => (
                  <tr key={`${p.invoiceId}-${i}`}>
                    <td className="num case-large -order-2">{day(p.date)}</td>
                    <td data-label="Fournisseur" className="case-large">
                      <div>
                        {p.supplier}
                        <p className="text-xs text-muted">{p.establishment}</p>
                      </div>
                    </td>
                    <td data-label="Pièce" className="case-large">
                      {p.source === "reception" ? (
                        <Link href={`/achats/commandes/${p.invoiceId}`} className="hover:text-accent">
                          {p.invoiceNumber} <span className="text-xs text-muted">(réception)</span>
                        </Link>
                      ) : p.source === "pennylane" ? (
                        <span>
                          n° {p.invoiceNumber} <span className="text-xs text-muted">(Pennylane)</span>
                        </span>
                      ) : central ? (
                        <Link href={`/achats/factures/${p.invoiceId}`} className="hover:text-accent">
                          n° {p.invoiceNumber}
                        </Link>
                      ) : (
                        <span>n° {p.invoiceNumber}</span>
                      )}
                    </td>
                    <td className="num text-right whitespace-nowrap" data-label="Prix HT">
                      {formatUnitPrice(p.unitPriceHt)}
                    </td>
                    <td className="-order-1 text-right" data-label="Variation">
                      <ChangeBadge pct={p.changePct} thresholdPct={threshold} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
