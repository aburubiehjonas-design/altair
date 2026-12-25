import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PHONE_CARDS, PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import type { Metadata } from "next";
import { AutoForm } from "@/components/purchasing/auto-form";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { supplierComparison } from "@/lib/services/purchasing/supplier-offers";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";
import { D, Money, formatEUR, formatUnitPrice } from "@/lib/finance";
import { FigureInline } from "@/components/finance/figure";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { Pager } from "@/components/ui/pager";
import { cn } from "@/components/ui/cn";
import {
  Badge,
  Card,
  EmptyState,
  Input,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { francoLabel, francoOf } from "@/lib/purchasing/franco";
import { pluriel } from "@/lib/format/pluriel";
import { trouveMots } from "@/lib/format/sans-accent";

export const metadata: Metadata = { title: "Comparatif fournisseurs" };

const PAGE = 50;
const DAYS = ["L", "M", "M", "J", "V", "S", "D"];
const missing = <span className="text-xs text-muted">Donnée manquante</span>;
const pct = (v: D) => `${v.gt(0) ? "+" : ""}${v.toString().replace(".", ",")} %`;
const eur0 = (v: D) => formatEUR(Money.of(v)).replace(",00 €", " €");
/** Prix ramené au kg, au L ou à la pièce : 2 décimales, 3 sous 1 € (0,225 € la pièce). */
const unitPrice = (v: D) => formatUnitPrice(v.toDecimalPlaces(v.lt(1) ? 3 : 2, D.ROUND_HALF_UP));
const day = (iso: string) => iso.split("-").reverse().join("/");
const ago = (iso: string, today: string) => {
  const n = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${iso}T00:00:00Z`)) / 86_400_000);
  return n <= 0 ? "aujourd'hui" : n === 1 ? "hier" : `il y a ${n} j`;
};

type FeeSupplier = {
  deliveryFeeMode: string;
  deliveryFeeFixed: string | null;
  deliveryFeePercent: string | null;
  deliveryFeeTiers: { from: string; fee: string }[] | null;
};
/** Frais de livraison en clair. Mode « none » : aucun frais renseigné sur la fiche (jamais présenté comme « offerts »). */
function feeText(s: FeeSupplier) {
  if (s.deliveryFeeMode === "fixed")
    return s.deliveryFeeFixed
      ? new D(s.deliveryFeeFixed).isZero()
        ? "Offerts"
        : `${formatEUR(Money.of(s.deliveryFeeFixed))} par livraison`
      : null;
  if (s.deliveryFeeMode === "percent")
    return s.deliveryFeePercent
      ? `${new D(s.deliveryFeePercent).times(100).toDecimalPlaces(2).toString().replace(".", ",")} % de la commande`
      : null;
  if (s.deliveryFeeMode === "tiers") {
    const t = s.deliveryFeeTiers ?? [];
    if (t.length === 2 && new D(t[0]!.from).isZero() && new D(t[0]!.fee).gt(0) && new D(t[1]!.fee).isZero())
      return `${eur0(new D(t[0]!.fee))} sous ${eur0(new D(t[1]!.from))}, puis offerts`;
    return t.length ? `${t.length} paliers` : null;
  }
  return "aucun renseigné";
}

export default async function OffersComparisonPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const [data, logos] = await Promise.all([
    supplierComparison(s.ctx, scope.establishmentIds),
    suppliersWithLogo(s.ctx),
  ]);
  const vue = sp.vue === "produits" ? "produits" : "fournisseurs";
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const famille = typeof sp.famille === "string" ? sp.famille : "";
  const families = [...new Set(data.products.map((p) => p.item.family).filter((f): f is string => !!f))].sort((a, b) =>
    a.localeCompare(b, "fr"),
  );
  const products = data.products
    .filter((p) => (!famille || p.item.family === famille) && trouveMots(p.item.name, q))
    .sort((a, b) => {
      const sa = a.saving.value ? new D(a.saving.value) : new D(-1),
        sb = b.saving.value ? new D(b.saving.value) : new D(-1);
      return (
        sb.comparedTo(sa) ||
        (b.paidGapPct ?? new D(-1)).comparedTo(a.paidGapPct ?? new D(-1)) ||
        a.item.name.localeCompare(b.item.name, "fr")
      );
    });
  const pages = Math.max(1, Math.ceil(products.length / PAGE));
  const page = Math.min(pages, Math.max(1, Number(sp.page) || 1));
  const href = (o: { vue?: string; page?: number }) => {
    const p = new URLSearchParams();
    const v = o.vue ?? vue;
    if (v !== "fournisseurs") p.set("vue", v);
    if (scope.selection !== "all") p.set("e", scope.selection);
    if (famille && v === "produits") p.set("famille", famille);
    if (q && v === "produits") p.set("q", q);
    if (o.page && o.page > 1) p.set("page", String(o.page));
    return `/achats/comparatif${p.size ? `?${p}` : ""}`;
  };
  const k = data.kpis;

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Comparatif fournisseurs"
        description="Les prix de vos fournisseurs comparés au kilo, au litre ou à la pièce. Les économies sont estimées sur ce que vous avez acheté en 12 mois : ce n'est pas un résultat comptable."
      />

      {scope.establishments.length > 1 && (
        <AutoForm className="mb-4 flex flex-wrap items-center gap-2" label="Établissement">
          {vue !== "fournisseurs" && <input type="hidden" name="vue" value={vue} />}
          <Select name="e" defaultValue={scope.selection} className="h-9 w-auto text-meta" aria-label="Établissement">
            <option value="all">Tous les établissements</option>
            {scope.establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </AutoForm>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4" data-comparatif-kpis>
        <Kpi label="Produits comparables" value={String(k.comparable)} hint="vendus par au moins 2 fournisseurs" />
        <Kpi
          label="Achetés au meilleur prix"
          value={k.withPaid ? `${Math.round((k.atBest / k.withPaid) * 100)} %` : null}
          hint={
            k.withPaid ? `${k.atBest} sur ${k.withPaid}, d'après le dernier prix payé` : "aucun achat de ces produits"
          }
        />
        <Kpi
          label="Économies possibles sur 12 mois"
          estimate
          value={k.totalSaving.value === null ? null : eur0(new D(k.totalSaving.value))}
          hint="en achetant chaque produit au meilleur prix"
          title={[k.totalSaving.formula, ...k.totalSaving.warnings].join(" · ")}
        />
        <Kpi
          label="Mercuriales à mettre à jour"
          value={String(k.stale)}
          tone={k.stale ? "warning" : undefined}
          hint="plus de 30 jours sans nouveau prix"
        />
      </div>

      <StatusTabs
        label="Vue du comparatif"
        active={vue}
        items={[
          {
            key: "fournisseurs",
            label: "Par fournisseur",
            count: data.suppliers.length,
            href: href({ vue: "fournisseurs" }),
          },
          { key: "produits", label: "Par produit", count: data.products.length, href: href({ vue: "produits" }) },
        ]}
      />

      {vue === "fournisseurs" ? (
        <Card>
          {!data.suppliers.length ? (
            <EmptyState title="Aucune mercuriale">
              Importez la mercuriale de chaque fournisseur pour comparer leurs prix.
            </EmptyState>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table
                  className={`${tableClass} ${PHONE_CARDS_TROIS} md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5`}
                  data-comparatif-fournisseurs
                >
                  <thead>
                    <tr>
                      <th>Fournisseur</th>
                      <th>Le moins cher sur</th>
                      <th className="text-right">Écart moyen</th>
                      {/* Économies juste après les prix : sur tablette, la dernière colonne sortait de l'écran (audit 23/12). */}
                      <th className="text-right">Économies possibles</th>
                      {/* Frais, franco, jours et heure limite réunis (C03-034) : dix colonnes sortaient de l'écran d'une tablette. */}
                      <th>Livraison</th>
                      <th>Mercuriale</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.suppliers.map((r) => {
                      const sup = r.supplier;
                      const franco = francoOf(sup);
                      const fee = feeText(sup);
                      const share = r.compared ? Math.round((r.cheapest / r.compared) * 100) : 0;
                      return (
                        <tr key={sup.id} data-supplier-row={sup.name}>
                          <td>
                            <Link
                              href={`/fournisseurs/${sup.id}`}
                              className="flex items-center gap-2.5 hover:text-accent"
                            >
                              <SupplierAvatar id={sup.id} name={sup.name} logo={logos.get(sup.id)} size="sm" />
                              <span>
                                <span className="line-clamp-2 font-semibold break-words" title={sup.name}>
                                  {sup.name}
                                </span>
                                <span className="block text-xs text-muted">
                                  {sup.family ? `${sup.family} · ` : ""}
                                  {pluriel(r.references, "référence")}
                                </span>
                              </span>
                            </Link>
                          </td>
                          <td data-label="Le moins cher sur" className={r.compared ? undefined : "case-ligne"}>
                            {r.compared ? (
                              <span
                                className="flex items-center gap-2"
                                title={`Meilleur prix sur ${r.cheapest} des ${r.compared} produits qu'un autre fournisseur vend aussi`}
                              >
                                <span className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-2">
                                  <span
                                    className="block h-full rounded-full bg-success"
                                    style={{ width: `${share}%` }}
                                  />
                                </span>
                                <span className="num whitespace-nowrap">
                                  {r.cheapest} / {r.compared}
                                </span>
                              </span>
                            ) : (
                              <span className="text-xs text-muted">Aucun produit en concurrence</span>
                            )}
                          </td>
                          <td
                            data-label="Écart moyen"
                            className={cn(
                              "num text-right font-semibold whitespace-nowrap",
                              vide(!r.compared),
                              r.avgGapPct?.gt(0) ? "text-danger" : "text-success",
                            )}
                          >
                            {r.avgGapPct === null ? "—" : r.avgGapPct.isZero() ? "0 %" : pct(r.avgGapPct)}
                          </td>
                          <td
                            data-label="Économies possibles"
                            className={cn("num text-right font-semibold", vide(!r.compared))}
                            title={
                              r.savingProducts
                                ? `${pluriel(r.savingProducts, "produit")} achetés chez lui moins chers ailleurs · estimation`
                                : undefined
                            }
                          >
                            {/* Sans produit en concurrence, rien n'a été comparé : un « 0 € » vert disait qu'il est au meilleur prix (C03-224). */}
                            {r.saving.amount.gt(0) ? (
                              eur0(r.saving.amount)
                            ) : r.compared ? (
                              <span className="text-success">0 €</span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td data-label="Livraison" className="case-large">
                            <div className="space-y-1 text-xs text-muted min-w-40">
                              <p>Frais : {fee ?? "donnée manquante"}</p>
                              {/* Même lecture que Fournisseurs : bouteilles et litres compris, vide = sans franco (C03-248). */}
                              <p className="num">{franco ? francoLabel(franco).replace(/ HT$/, "") : "Sans franco"}</p>
                              <span
                                className="flex gap-0.5"
                                aria-label={
                                  sup.deliveryDays.length
                                    ? `Livre : ${sup.deliveryDays.map((d) => ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"][d - 1]).join(", ")}`
                                    : "Tous les jours"
                                }
                              >
                                {DAYS.map((d, i) => {
                                  const on = !sup.deliveryDays.length || sup.deliveryDays.includes(i + 1);
                                  return (
                                    <span
                                      key={i}
                                      className={cn(
                                        "grid h-5 w-5 place-items-center rounded text-xs font-semibold",
                                        on ? "bg-accent-soft text-accent" : "bg-surface-2 text-muted",
                                      )}
                                    >
                                      {d}
                                    </span>
                                  );
                                })}
                              </span>
                              <p>
                                Heure limite : <span className="num">{sup.orderCutoff ?? "donnée manquante"}</span>
                              </p>
                            </div>
                          </td>
                          <td data-label="Mercuriale">
                            {r.lastPriceDate ? (
                              <Badge
                                tone={r.stale ? "warning" : "success"}
                                title={`Dernier prix reçu le ${day(r.lastPriceDate)}`}
                              >
                                {ago(r.lastPriceDate, data.today)}
                              </Badge>
                            ) : (
                              missing
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <dl className="mt-4 grid gap-x-8 gap-y-1.5 border-t border-border pt-3 text-xs text-muted sm:grid-cols-2">
                <div>
                  <dt className="inline font-semibold text-fg">Le moins cher sur</dt>{" "}
                  <dd className="inline">
                    : produits où il a le meilleur prix, parmi ceux qu&apos;un autre fournisseur vend aussi.
                  </dd>
                </div>
                <div>
                  <dt className="inline font-semibold text-fg">Écart moyen</dt>{" "}
                  <dd className="inline">
                    : de combien il est plus cher que le meilleur prix, en moyenne sur ces produits (0 % = toujours le
                    moins cher).
                  </dd>
                </div>
                <div>
                  <dt className="inline font-semibold text-fg">Économies possibles</dt>{" "}
                  <dd className="inline">
                    : (dernier prix payé chez lui − meilleur prix ailleurs) × quantité achetée sur 12 mois. Estimation.
                  </dd>
                </div>
                <div>
                  <dt className="inline font-semibold text-fg">Mercuriale</dt>{" "}
                  <dd className="inline">
                    : date du dernier prix reçu. Orange au-delà de 30 jours : le comparatif peut être faux.
                  </dd>
                </div>
              </dl>
            </>
          )}
        </Card>
      ) : (
        <Card>
          <form method="get" className="mb-3 flex flex-wrap items-center gap-2">
            <input type="hidden" name="vue" value="produits" />
            {scope.selection !== "all" && <input type="hidden" name="e" value={scope.selection} />}
            <Input
              name="q"
              defaultValue={q}
              placeholder="Rechercher un produit"
              className="h-9 w-56 text-meta"
              aria-label="Rechercher un produit"
            />
            {families.length > 0 && (
              <Select name="famille" defaultValue={famille} className="h-9 w-auto text-meta" aria-label="Famille">
                <option value="">Toutes les familles</option>
                {families.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </Select>
            )}
            <button className={buttonClass("secondary", "sm") + " h-9"}>Filtrer</button>
            <span className="ml-auto text-xs text-muted">
              {pluriel(products.length, "produit")} · les plus grosses économies d&apos;abord
            </span>
          </form>
          {!products.length ? (
            <EmptyState
              title={
                data.products.length ? "Aucun produit pour ce filtre" : "Aucun produit vendu par deux fournisseurs"
              }
            >
              Importez la mercuriale de chaque fournisseur : un produit proposé par deux fournisseurs apparaît ici.
            </EmptyState>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className={`${tableClass} ${PHONE_CARDS}`} data-comparatif-produits>
                  <thead>
                    <tr>
                      <th>Produit</th>
                      <th>Meilleur prix</th>
                      <th>2e offre</th>
                      <th>Vous payez</th>
                      <th className="text-right">Écart</th>
                      <th className="text-right">Acheté sur 12 mois</th>
                      <th className="text-right">Économie possible</th>
                    </tr>
                  </thead>
                  <tbody>
                    {products.slice((page - 1) * PAGE, page * PAGE).map((p) => (
                      <tr key={p.item.id} data-product-row={p.item.name}>
                        <td>
                          <Link href={`/achats/prix/${p.item.id}`} className="font-semibold hover:text-accent">
                            {p.item.name}
                          </Link>
                          <details className="text-xs text-muted">
                            <summary className="min-h-8 cursor-pointer py-1.5">
                              {`comparé ${p.base.label.replace("par L", "par litre")}`}
                              {p.base.content
                                ? ` (1 ${p.base.itemUnit} = ${unitCount(p.base.content.quantity, p.base.content.unit)})`
                                : ""}{" "}
                              · {p.prices.length} fournisseurs
                            </summary>
                            <ul className="mt-1 space-y-0.5">
                              {p.prices.map((x) => (
                                <li key={x.supplierId} className="num">
                                  {x.supplierName} : {unitPrice(x.normalized)} {p.base.label}
                                  {x.gapPct && !x.gapPct.isZero() ? ` (${pct(x.gapPct)})` : ""}
                                </li>
                              ))}
                            </ul>
                            {p.incomparable > 0 && (
                              <p className="mt-1 text-warning">
                                {pluriel(p.incomparable, "offre non comparable", "offres non comparables")} : unité ou
                                contenu à préciser.
                              </p>
                            )}
                          </details>
                        </td>
                        <td data-label="Meilleur prix">
                          <div className="min-w-0 max-md:text-right">
                            <span className="num font-semibold text-success">
                              {unitPrice(p.best!.normalized)} {p.base.label.replace("par ", "/ ")}
                            </span>
                            <span className="line-clamp-2 text-xs text-muted" title={p.best!.supplierName}>
                              {p.best!.supplierName}
                            </span>
                          </div>
                        </td>
                        <td data-label="2e offre">
                          <div className="min-w-0 max-md:text-right">
                            {p.second ? (
                              <>
                                <span className="num">
                                  {unitPrice(p.second.normalized)} {p.base.label.replace("par ", "/ ")}
                                </span>
                                <span className="line-clamp-2 text-xs text-muted" title={p.second.supplierName}>
                                  {p.second.supplierName}
                                  {p.second.gapPct && !p.second.gapPct.isZero()
                                    ? ` · ${pct(p.second.gapPct)}`
                                    : " · même prix"}
                                </span>
                              </>
                            ) : (
                              "—"
                            )}
                          </div>
                        </td>
                        <td data-label="Vous payez">
                          <div className="min-w-0 max-md:text-right">
                            {p.lastPaid?.normalized ? (
                              <>
                                <span className="num">
                                  {unitPrice(p.lastPaid.normalized)} {p.base.label.replace("par ", "/ ")}
                                </span>
                                <span className="block text-xs text-muted">
                                  {p.lastPaid.supplier}, le {day(p.lastPaid.date)}
                                </span>
                              </>
                            ) : p.lastPaid ? (
                              <span
                                data-manque="Unité du prix payé impossible à comparer."
                                className="text-xs text-muted"
                                title="Unité du prix payé impossible à comparer"
                              >
                                Donnée manquante
                              </span>
                            ) : (
                              <span className="text-xs text-muted">Jamais acheté</span>
                            )}
                          </div>
                        </td>
                        <td
                          data-label="Écart"
                          className={cn(
                            "num text-right font-semibold",
                            p.paidGapPct?.gt(0) ? "text-danger" : "text-success",
                          )}
                        >
                          {p.paidGapPct === null ? "—" : p.paidGapPct.gt(0) ? pct(p.paidGapPct) : "0 %"}
                        </td>
                        <td data-label="Acheté sur 12 mois" className="num text-right">
                          {p.quantity12mInBase && p.quantity12mInBase.gt(0)
                            ? unitCount(
                                p.quantity12mInBase.toDecimalPlaces(
                                  p.quantity12mInBase.gte(10) ? 0 : 1,
                                  D.ROUND_HALF_UP,
                                ),
                                p.base.unit,
                              )
                            : "—"}
                        </td>
                        <td data-label="Économie possible" className="text-right font-semibold">
                          <FigureInline figure={p.saving} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <MotsDuTableau
                mots={{
                  "2e offre": "Le meilleur prix chez un autre fournisseur que le moins cher.",
                  "Vous payez": "Le dernier prix que vous avez payé pour ce produit.",
                  Écart:
                    "De combien votre dernier prix dépasse le meilleur prix. 0 % : vous payez déjà le meilleur prix.",
                  "Économie possible":
                    "Ce que vous auriez gagné sur vos achats des 12 derniers mois en payant le meilleur prix. C'est une estimation.",
                }}
              />
              <Pager
                className="mt-4"
                page={page}
                pages={pages}
                href={(n) => href({ page: n })}
                label="Pages des produits"
              />
              <p className="mt-3 border-t border-border pt-3 text-xs text-muted">
                Prix HT. Les offres masquées, les fournisseurs archivés et les produits vendus par un seul fournisseur
                sont exclus. Unité impossible à comparer : « Donnée manquante », jamais 0.
              </p>
            </>
          )}
        </Card>
      )}
    </>
  );
}

function Kpi({
  label,
  value,
  hint,
  estimate,
  tone,
  title,
}: {
  label: string;
  value: string | null;
  hint: string;
  estimate?: boolean;
  tone?: "warning";
  title?: string;
}) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs" title={title}>
      <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
        {label}
        {estimate && <Badge tone="warning">estimation</Badge>}
      </p>
      <p className={cn("num mt-1 text-2xl font-bold", tone === "warning" && "text-warning")}>
        {value ?? <span className="block text-base font-normal leading-tight text-muted">Donnée manquante</span>}
      </p>
      <p className="mt-0.5 text-xs text-muted">{hint}</p>
    </div>
  );
}
