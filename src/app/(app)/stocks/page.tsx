import { unitCount } from "@/lib/format/quantite";
import { pluriel } from "@/lib/format/pluriel";
import { trouveMots } from "@/lib/format/sans-accent";
import { requireCentralPurchasingPage } from "@/lib/purchasing/central-guard";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { ProductThumb } from "@/components/purchasing/module-header";
import { productImage } from "@/lib/purchasing/product-images";
import { itemDisplayPhotos } from "@/lib/services/purchasing/product-photo-library";
import { Download, Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { stockLevels, type StockRow } from "@/lib/services/purchasing/stocks-niveaux";
import { productVocabulary } from "@/lib/services/purchasing/products";
import { Money, formatEUR, formatQuantity, formatUnitPrice, valuationLabel } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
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
import { Pager } from "@/components/ui/pager";
import { PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import { FigureCard } from "@/components/finance/figure";
import { loadScope } from "../scope-data";

export const metadata: Metadata = { title: "Stock" };
const day = (d: string) => d.split("-").reverse().join("/");
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const STALE_DAYS = 90;
/** Produits par page : 210 lignes faisaient 15 600 px au téléphone (C03-022). */
const PAGE = 30;

const statusBadge = (r: StockRow) =>
  ({
    inconnu: <Badge>Inconnu</Badge>,
    rupture: <Badge tone="danger">Rupture</Badge>,
    sous_minimum: <Badge tone="warning">Sous le minimum</Badge>,
    ok: <Badge tone="success">OK</Badge>,
  })[r.status];

/** Stock théorique (FIN-STOCK-005) : chiffre séparé, jamais à la place du stock compté. */
function theoCell(r: StockRow) {
  const t = r.theoretical;
  if (!t) return <span className="text-xs font-normal text-muted">Donnée manquante</span>;
  // Donnée manquante d'abord : sans inventaire validé ou sans vente importée, rien n'est mesuré (ni couvert, ni non couvert).
  if (t.consumed === null || t.quantity === null) {
    const reason = r.uncounted
      ? "Case laissée vide au dernier inventaire : stock inconnu."
      : t.since
        ? "Aucune vente importée depuis le dernier inventaire."
        : "Aucun inventaire validé.";
    return (
      <span data-manque={reason} className="text-xs font-normal text-muted" title={reason}>
        Donnée manquante
      </span>
    );
  }
  if (!t.covered)
    return (
      <span className="text-xs text-muted" title={t.warnings.join(" ")}>
        non couvert
      </span>
    );
  const title = [
    `Stock en continu (${formatQuantity(r.quantity!)} : dernier inventaire + entrées − pertes) − consommation théorique (${unitCount(t.consumed, r.item.unit)}) depuis l'inventaire du ${day(t.since!)}.`,
    "Estimation de gestion : ventes × fiches techniques.",
    ...t.warnings,
  ].join(" ");
  return (
    <span title={title} className={t.quantity.lt(0) ? "text-danger" : undefined}>
      {unitCount(t.quantity, r.item.unit)}
      {t.warnings.length > 0 && (
        <span className="ml-1 text-xs text-warning" aria-label="Avertissement">
          !
        </span>
      )}
    </span>
  );
}

export default async function StockPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("stock.view");
  // Réservé à l'administration ALTAIR (v0.235) : les restaurants n'ont que la base du module Achats.
  await requireCentralPurchasingPage();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishmentIds[0];
  const canManage = hasPermission(s.ctx, "stock.manage");
  if (!est)
    return (
      <>
        <PageHeader eyebrow="ALTAIR Stocks" title="Stock" />
        <EmptyState title="Aucun établissement accessible" />
      </>
    );
  const today = todayParis();
  const [all, vocab, own] = await Promise.all([
    stockLevels(s.ctx, est, { theoretical: true }),
    productVocabulary(s.ctx),
    itemDisplayPhotos(s.ctx),
  ]);
  const q = one("q").trim().toLowerCase(),
    fam = one("famille"),
    zone = one("zone"),
    view = one("vue") || "tous";
  const rows = all.filter(
    (r) =>
      (!q ||
        trouveMots(`${r.item.name} ${r.item.supplierRef ?? ""}`, q) ||
        (r.item.barcode ?? "") === q.replace(/\s/g, "")) &&
      (!fam || r.item.family === fam) &&
      (!zone || r.item.storageZone === zone) &&
      (view === "tous" ||
        (view === "alertes" && (r.status === "rupture" || r.status === "sous_minimum")) ||
        (view === "sans-mouvement" && (!r.lastMovement || daysBetween(r.lastMovement, today) > STALE_DAYS))),
  );
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(one("p"))) || 1));
  const shown = rows.slice((page - 1) * PAGE, page * PAGE);
  const pageHref = (p: number) =>
    `/stocks?${new URLSearchParams({ e: est, q: one("q"), famille: fam, zone, vue: view, p: String(p) })}`;
  const known = all.filter((r) => r.quantity !== null);
  const totalValue = Money.sum(known.map((r) => r.value ?? Money.zero()));
  const alerts = all.filter((r) => r.status === "rupture" || r.status === "sous_minimum").length;
  const uncounted = all.filter((r) => r.uncounted).length;
  const noPrice = known.filter((r) => r.value === null && r.quantity!.gt(0)).length;
  const noInventory = all.length > 0 && !known.length && !uncounted;
  // Colonne vide sur chaque ligne tant qu'aucun seuil n'est réglé : elle revient au premier (C03-254).
  const withLevels = all.some((r) => r.minStock || r.targetStock);
  const exportQs = new URLSearchParams({ e: est }).toString();
  const coverage = all[0]?.theoretical?.coverage ?? null;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Stocks"
        title="Stock"
        description="Stock en continu : dernier inventaire validé + achats − pertes. Les seuils déclenchent les alertes et les quantités à commander."
        actions={
          <div className="flex flex-wrap gap-2">
            <a href={`/stocks/export?${exportQs}`} className={buttonClass("secondary", "sm") + " h-9"}>
              <Download className="h-4 w-4" /> Exporter
            </a>
            {canManage && (
              <Link href="/stocks/produits/nouveau" className={buttonClass("primary", "sm") + " h-9"}>
                <Plus className="h-4 w-4" /> Nouveau produit
              </Link>
            )}
          </div>
        }
      />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4 [&>section]:p-5">
        <Card>
          <p className="min-h-[22px] text-meta font-medium leading-snug text-muted">Valeur du stock HT</p>
          <p
            className={`num mt-2 font-bold ${known.length ? "whitespace-nowrap text-h2 leading-none tracking-[-0.035em]" : "text-body"}`}
          >
            {known.length ? formatEUR(totalValue) : "Donnée manquante"}
          </p>
          <p className="mt-1 text-xs text-muted">
            {all[0] ? valuationLabel(all[0].method) : "Dernier prix d'achat"} · estimation de gestion
            {uncounted > 0 && ` · hors ${pluriel(uncounted, "produit non compté", "produits non comptés")}`}
            {noPrice > 0 && ` · hors ${pluriel(noPrice, "produit sans prix", "produits sans prix")}`}
          </p>
        </Card>
        <Card>
          <p className="min-h-[22px] text-meta font-medium leading-snug text-muted">Produits en alerte</p>
          <p
            className={`num mt-2 font-bold ${known.length ? "text-h1 leading-none tracking-[-0.035em]" : "text-body"}`}
          >
            {known.length ? alerts : "Donnée manquante"}
          </p>
          <p className="mt-1 text-xs text-muted">Rupture ou sous le minimum</p>
        </Card>
        <Card>
          <p className="min-h-[22px] text-meta font-medium leading-snug text-muted">Produits suivis</p>
          <p className="num mt-2 text-h1 font-bold leading-none tracking-[-0.035em]">{all.length}</p>
          <p className="mt-1 text-xs text-muted">Actifs</p>
        </Card>
        {coverage ? (
          <FigureCard figure={{ ...coverage, label: "Couverture des ventes" }} />
        ) : (
          <Card>
            <p className="min-h-[22px] text-meta font-medium leading-snug text-muted">Couverture des ventes</p>
            <p className="mt-2 text-body font-bold">Donnée manquante</p>
          </Card>
        )}
      </div>
      <Card>
        <form
          method="get"
          className={`mb-4 grid grid-cols-2 gap-2 ${scope.establishments.length > 1 ? "lg:grid-cols-[1.1fr_1.3fr_1fr_1fr_1.1fr_auto]" : "lg:grid-cols-[1.3fr_1fr_1fr_1.1fr_auto]"}`}
          aria-label="Filtrer le stock"
        >
          {scope.establishments.length > 1 ? (
            <div className="col-span-2 sm:col-span-1">
              <label htmlFor="s-e" className="mb-1.5 block text-meta font-medium text-fg">
                Établissement
              </label>
              <Select id="s-e" name="e" defaultValue={est} className="h-9 text-meta">
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
          ) : (
            <input type="hidden" name="e" value={est} />
          )}
          <div className="col-span-2 sm:col-span-1">
            <label htmlFor="s-q" className="mb-1.5 block text-meta font-medium text-fg">
              Rechercher
            </label>
            <Input id="s-q" name="q" defaultValue={one("q")} className="h-9 text-meta" placeholder="Nom ou référence" />
          </div>
          <div>
            <label htmlFor="s-f" className="mb-1.5 block text-meta font-medium text-fg">
              Famille
            </label>
            <Select id="s-f" name="famille" defaultValue={fam} className="h-9 text-meta">
              <option value="">Toutes</option>
              {vocab.families.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="s-z" className="mb-1.5 block text-meta font-medium text-fg">
              Zone
            </label>
            <Select id="s-z" name="zone" defaultValue={zone} className="h-9 text-meta">
              <option value="">Toutes</option>
              {vocab.zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="s-v" className="mb-1.5 block text-meta font-medium text-fg">
              Afficher
            </label>
            <Select id="s-v" name="vue" defaultValue={view} className="h-9 text-meta">
              <option value="tous">Tous les produits</option>
              <option value="alertes">En alerte</option>
              <option value="sans-mouvement">Sans mouvement ({STALE_DAYS} j)</option>
            </Select>
          </div>
          <div className="flex items-end">
            <button className={buttonClass("secondary", "sm") + " h-9 w-full pointer-coarse:h-12"}>Filtrer</button>
          </div>
        </form>
        {all.some((r) => r.levelSource === "theorique") && (
          <p className="mb-4 rounded-tile border border-info/25 bg-info/8 px-4 py-3 text-xs leading-relaxed text-info">
            Réglage de l&apos;établissement : les états et les quantités à commander suivent le stock théorique
            (estimation ventes × fiches) quand il est calculable, marqué « théo. ».{" "}
            <Link href={`/stocks/seuils?e=${est}`} className="underline">
              Modifier
            </Link>
          </p>
        )}
        {noInventory && (
          <p className="mb-4 rounded-tile border border-info/25 bg-info/8 px-4 py-3 text-xs leading-relaxed text-info">
            Aucun inventaire validé pour cet établissement : quantités, valeur et état sont une donnée manquante. Ils
            s&apos;affichent dès le premier comptage.{" "}
            <LienIci href="/stocks/inventaires" className="underline">
              Faire un inventaire
            </LienIci>
          </p>
        )}
        {!all.length ? (
          <EmptyState
            title="Aucun produit"
            action={
              canManage ? (
                <Link href="/stocks/produits/nouveau" className={buttonClass("secondary", "sm")}>
                  Créer un produit
                </Link>
              ) : undefined
            }
          >
            Créez vos produits ici, ou ils seront ajoutés automatiquement depuis vos factures d&apos;achat (case « Suivi
            prix »).
          </EmptyState>
        ) : !rows.length ? (
          <p className="py-6 text-center text-sm text-muted">Aucun produit ne correspond aux filtres.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className={`${tableClass} ${PHONE_CARDS_TROIS} md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5`}>
              <thead>
                <tr>
                  <th>Produit</th>
                  {!noInventory && <th className="text-right">En stock</th>}
                  {!noInventory && (
                    <th
                      className="text-right"
                      title="Stock en continu (dernier inventaire + entrées − pertes) − consommation théorique (ventes × fiches) depuis le dernier inventaire. Estimation de gestion, ne remplace pas le stock en continu."
                    >
                      Théorique
                    </th>
                  )}
                  {withLevels && <th className="text-right">Minimum / cible</th>}
                  {!noInventory && <th className="text-right">À commander</th>}
                  <th className="text-right">Dernier prix HT</th>
                  {!noInventory && <th className="text-right">Valeur HT</th>}
                  {!noInventory && <th>État</th>}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.item.id}>
                    <td className="case-large -order-2">
                      <span className="flex items-start gap-3">
                        <ProductThumb
                          src={productImage(r.item.name, r.item.family, r.item.category, own.get(r.item.id))}
                          size="sm"
                        />
                        <span className="min-w-0">
                          <Link
                            href={`/stocks/produits/${r.item.id}?e=${est}`}
                            className="font-medium hover:text-accent"
                          >
                            {r.item.name}
                          </Link>
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            {r.item.family && <Badge>{r.item.family}</Badge>}
                            {r.item.storageZone && <span className="text-xs text-muted">{r.item.storageZone}</span>}
                          </div>
                        </span>
                      </span>
                    </td>
                    {!noInventory && (
                      <td data-label="En stock" className="num text-right font-medium">
                        {r.quantity === null ? (
                          <span
                            className="text-xs font-normal text-muted"
                            title={
                              r.uncounted ? "Case laissée vide au dernier inventaire." : "Aucun inventaire validé."
                            }
                          >
                            {r.uncounted ? "Non compté" : "Donnée manquante"}
                          </span>
                        ) : (
                          unitCount(r.quantity, r.item.unit)
                        )}
                      </td>
                    )}
                    {!noInventory && (
                      <td
                        data-label="Théorique"
                        className={`num text-right ${vide(r.quantity === null)}`}
                        data-theoretical={r.item.name}
                      >
                        {theoCell(r)}
                      </td>
                    )}
                    {withLevels && (
                      <td
                        data-label="Minimum / cible"
                        className={`num whitespace-nowrap text-right text-muted ${vide(!r.minStock && !r.targetStock)}`}
                      >
                        {r.minStock || r.targetStock
                          ? `${r.minStock ? formatQuantity(r.minStock) : "—"} / ${r.targetStock ? formatQuantity(r.targetStock) : "—"}`
                          : "—"}
                      </td>
                    )}
                    {!noInventory && (
                      <td data-label="À commander" className={`num text-right ${vide(!r.toOrder?.gt(0))}`}>
                        {r.toOrder && r.toOrder.gt(0) ? unitCount(r.toOrder, r.item.unit) : "—"}
                      </td>
                    )}
                    <td data-label="Dernier prix HT" className="num text-right">
                      {r.price ? (
                        <span
                          className="whitespace-nowrap"
                          title={
                            r.price.source === "catalogue"
                              ? "Prix catalogue (aucune facture)"
                              : `${r.price.supplier}, ${r.price.source === "pennylane" ? "facture Pennylane" : "facture"} du ${day(r.price.date)}`
                          }
                        >
                          {formatUnitPrice(r.price.price)}
                          {r.price.source === "catalogue" && <span className="ml-1 text-xs text-muted">cat.</span>}
                        </span>
                      ) : (
                        <span data-manque="Aucun prix d'achat connu pour ce produit." className="text-xs text-muted">
                          Donnée manquante
                        </span>
                      )}
                    </td>
                    {!noInventory && (
                      <td data-label="Valeur HT" className={`num text-right ${vide(r.quantity === null && !r.value)}`}>
                        {r.value ? (
                          <span
                            title={
                              r.unitCost && r.method !== "dernier_prix"
                                ? `Coût unitaire retenu : ${formatUnitPrice(r.unitCost.toString())}`
                                : undefined
                            }
                          >
                            {formatEUR(r.value)}
                          </span>
                        ) : (
                          <span
                            data-manque="Il manque le prix ou le comptage d'un produit pour calculer sa valeur."
                            className="text-xs text-muted"
                          >
                            Donnée manquante
                          </span>
                        )}
                      </td>
                    )}
                    {!noInventory && (
                      <td data-label="État" className="-order-1">
                        {statusBadge(r)}
                        {r.levelSource === "theorique" && (
                          <span
                            className="ml-1 text-xs text-muted"
                            title="État et quantité à commander calculés sur le stock théorique (réglage de l'établissement)"
                          >
                            théo.
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} pages={pages} href={pageHref} />
            <p className="mt-3 text-xs text-muted">
              {rows.length} produit{rows.length > 1 ? "s" : ""} · stock au {day(today)} · « cat. » = prix catalogue
              saisi sur la fiche, faute de facture.
            </p>
          </div>
        )}
      </Card>
    </>
  );
}
