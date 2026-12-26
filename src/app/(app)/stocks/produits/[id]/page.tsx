import { PhoneFold } from "@/components/ui/phone-fold";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import { FormPending } from "@/components/ui/form-pending";
import { isCentralPurchasing, isCentralPurchasingPath } from "@/lib/purchasing/central";
import { productCategories } from "@/lib/stock/inventory-groups";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { LOSS_REASONS } from "@/lib/services/purchasing/products-commun";
import { getProduct, productVocabulary } from "@/lib/services/purchasing/products";
import { productMovements } from "@/lib/services/purchasing/stocks-mouvements";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { D, EXPENSE_CATEGORIES, formatEUR, formatQuantity, formatUnitPrice } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Button, Card, CardTitle, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { FamilyPicker, LossForm, ProductForm, SettingsForm } from "../../product-forms";
import { archiveProductAction, convertContentUnitAction } from "../../product-actions";
import { recipesUsingItem } from "@/lib/services/purchasing/recipes";
import { archiveWarning } from "@/lib/recipes/archive-warning";
import { AskForm } from "@/components/ui/ask-form";
import { contentUnitPlan } from "@/lib/services/purchasing/product-content-unit";
import { itemDisplayPhotos } from "@/lib/services/purchasing/product-photo-library";
import { productImage } from "@/lib/purchasing/product-images";
import { ProductPhoto } from "./product-photo";
import { ProductOffers } from "./product-offers";
import { offerComparison } from "@/lib/services/purchasing/supplier-offers";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";

export const metadata: Metadata = { title: "Produit" };
const day = (d: string) => d.split("-").reverse().join("/");
const dec = (v: string | null) => (v ? formatQuantity(v) : "");

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("stock.view");
  const { id } = await params;
  const sp = await searchParams;
  const p = await getProduct(s.ctx, id);
  if (!p) notFound();
  const { item } = p;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishmentIds[0];
  const canManage = hasPermission(s.ctx, "stock.manage");
  const canPurchases = hasPermission(s.ctx, "purchases.view");
  const canOffers = hasPermission(s.ctx, "purchases.manage");
  const canDelete = await coversAllEstablishments(s.ctx);
  const openOffer = typeof sp.offre === "string" ? sp.offre : null;
  const [levels, moves, vocab, suppliers, own, cmp, logos, usedIn] = await Promise.all([
    est ? stockLevels(s.ctx, est, { includeArchived: true }) : [],
    productMovements(
      s.ctx,
      id,
      scope.establishments.map((e) => e.id),
    ),
    canManage ? productVocabulary(s.ctx) : { families: [], zones: [] },
    (canManage || canOffers) && canPurchases ? listSuppliers(s.ctx) : [],
    itemDisplayPhotos(s.ctx, [id]),
    canPurchases ? offerComparison(s.ctx, id) : null,
    canPurchases ? suppliersWithLogo(s.ctx) : new Map<string, number | null>(),
    canManage && canDelete && !item.archivedAt && hasPermission(s.ctx, "recipes.view")
      ? recipesUsingItem(s.ctx, id)
      : [],
  ]);
  // v0.366 : `lib:<id>` = photo de la photothèque ALTAIR (pas une photo du restaurant).
  const ownPhoto = own.get(id) ?? null;
  const restaurantPhoto = !!ownPhoto && !ownPhoto.startsWith("lib:");
  const r = levels.find((x) => x.item.id === id);
  const estName = scope.establishments.find((e) => e.id === est)?.name ?? "";
  const archiveQuestion =
    canDelete && !item.archivedAt
      ? archiveWarning(
          item.name,
          usedIn.map((u) => u.name),
          false,
          r?.quantity?.gt(0) ? `${unitCount(r.quantity, item.unit)} en stock${estName && ` (${estName})`}` : null,
        )
      : null;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Stocks"
        title={item.name}
        // Le stock d'abord : au téléphone, il fallait passer la photo, la fiche et les offres pour le trouver (C03-162).
        meta={
          <a href="#stock" className="underline-offset-2 hover:underline" data-stock-en-bref>
            En stock :{" "}
            <span className="font-semibold text-fg">
              {r && r.quantity !== null ? unitCount(r.quantity, item.unit) : "Donnée manquante"}
            </span>
            {estName && ` · ${estName}`}
          </a>
        }
        description={[
          EXPENSE_CATEGORIES.find((c) => c.code === item.category)?.label,
          item.family,
          item.storageZone,
          `unité : ${item.unit}`,
          item.packLabel && item.packSize ? `${item.packLabel} de ${unitCount(item.packSize, item.unit)}` : null,
          item.archivedAt ? "archivé" : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        actions={
          <div className="flex items-center gap-3">
            <Link href={`/achats/prix/${id}`} className={buttonClass("secondary", "sm")}>
              Historique des prix
            </Link>
            <Link
              href={isCentralPurchasing(s.user) ? `/stocks?e=${est ?? ""}` : "/achats/mercuriales"}
              className="text-sm text-muted hover:text-fg max-sm:hidden"
            >
              ← {isCentralPurchasing(s.user) ? "Stock" : "Mercuriales"}
            </Link>
          </div>
        }
      />
      {sp.cree === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Produit créé." />
        </div>
      )}
      {sp.contenance === "1" && (
        <div className="mb-4" data-content-unit-done>
          <Alert
            tone="success"
            title={`Compté en ${item.unit} : 1 ${item.packLabel ?? "colis"} = ${unitCount(item.packSize ?? "1", item.unit)}.`}
          >
            Le prix, les seuils de stock, les fiches techniques et les commandes en cours sont convertis. Recomptez ce
            produit au prochain inventaire : son dernier comptage était dans l&apos;ancienne unité.
          </Alert>
        </div>
      )}
      {sp.contenance === "doublon" && (
        <div className="mb-4">
          <Alert tone="danger" title="Conversion impossible : ce produit existe déjà dans cette unité.">
            Archivez ou renommez l&apos;un des deux, puis recommencez.
          </Alert>
        </div>
      )}
      {sp.contenance === "partage" && (
        <div className="mb-4">
          <Alert
            tone="danger"
            title="Un autre établissement a une commande en cours ou des seuils de stock pour ce produit : demandez à un responsable de tous les établissements."
          />
        </div>
      )}
      {sp.contenance === "erreur" && (
        <div className="mb-4">
          <Alert tone="danger" title="Conversion impossible : indiquez d'abord la contenance (ex. 1 fût = 30 L)." />
        </div>
      )}
      {(() => {
        // « Compter en litres » (Jonas, 15/12/2026 : « il fallait mettre 90 litres pour 3 fûts »).
        const plan = canManage ? contentUnitPlan(item) : null;
        if (!plan) return null;
        const f = formatQuantity(plan.factor);
        return (
          <div
            className="mb-4 flex flex-col gap-3 rounded-2xl border border-accent/40 bg-accent-soft p-4 sm:flex-row sm:items-center"
            data-content-unit
          >
            <p className="min-w-0 flex-1 text-sm">
              <span className="font-semibold">Compter en {plan.to === "L" ? "litres" : "kilos"} ?</span> 1 {plan.from} ={" "}
              {f} {plan.to} : 3 {plan.from}s commandés deviennent{" "}
              {formatQuantity(new D(plan.factor).times(3).toString())} {plan.to} en stock et à la réception.
            </p>
            <form action={convertContentUnitAction}>
              <FormPending />
              <input type="hidden" name="id" value={id} />
              <Button type="submit" className="w-full sm:w-auto">
                Compter en {plan.to}
              </Button>
            </form>
          </div>
        );
      })()}
      {/* v0.357 : fiche complète, ouverte depuis Mercuriales (Produits et Références fournisseurs) ; tout se modifie ici. */}
      <div className="grid gap-6 xl:grid-cols-[1fr_1.6fr]">
        <Card>
          <CardTitle hint="Affichée dans Commander, le panier, les mercuriales et le stock">Photo du produit</CardTitle>
          <ProductPhoto
            itemId={id}
            name={item.name}
            src={productImage(item.name, item.family, item.category, ownPhoto)}
            own={restaurantPhoto}
            canManage={canManage || hasPermission(s.ctx, "purchases.manage")}
          />
          {canManage && (
            <div className="mt-4 max-w-xs sm:hidden">
              {/* Au téléphone la fiche est repliée : la famille se change ici. À l'ordinateur, elle est déjà dans la fiche. */}
              <FamilyPicker itemId={id} family={item.family} families={vocab.families} />
            </div>
          )}
        </Card>
        {canManage && (
          <Card>
            <CardTitle
              action={
                !canDelete && !item.archivedAt ? undefined : archiveQuestion ? (
                  <AskForm
                    action={archiveProductAction}
                    message={archiveQuestion}
                    confirmLabel="Oui, archiver"
                    data-archive-used
                  >
                    <input type="hidden" name="id" value={id} />
                    <input type="hidden" name="archived" value="1" />
                    <Button type="submit" variant="secondary" size="sm">
                      Archiver
                    </Button>
                  </AskForm>
                ) : (
                  <form action={archiveProductAction}>
                    <FormPending />
                    <input type="hidden" name="id" value={id} />
                    <input type="hidden" name="archived" value={item.archivedAt ? "0" : "1"} />
                    <Button type="submit" variant="secondary" size="sm">
                      {item.archivedAt ? "Restaurer" : "Archiver"}
                    </Button>
                  </form>
                )
              }
            >
              Fiche produit
            </CardTitle>
            <PhoneFold
              label="Voir et modifier la fiche"
              open={sp.allergenes === "1" || (!item.catalogPriceHt && !r?.price)}
            >
              <ProductForm
                unitLocked={p.used}
                openAllergens={sp.allergenes === "1"}
                units={PURCHASE_UNITS}
                categories={productCategories(item.category)}
                suppliers={suppliers.map((x) => ({ id: x.id, name: x.name }))}
                families={vocab.families}
                zones={vocab.zones}
                initial={{
                  id,
                  name: item.name,
                  unit: item.unit,
                  category: item.category,
                  family: item.family ?? "",
                  storageZone: item.storageZone ?? "",
                  packLabel: item.packLabel ?? "",
                  packSize: dec(item.packSize),
                  netQuantity: dec(item.netQuantity),
                  netUnit: item.netUnit ?? "",
                  defaultSupplierId: item.defaultSupplierId ?? "",
                  supplierRef: item.supplierRef ?? "",
                  vatRate: item.vatRate,
                  barcode: item.barcode ?? "",
                  catalogPriceHt: item.catalogPriceHt
                    ? formatUnitPrice(item.catalogPriceHt).replace(/\s?€$/, "").replace(/\s/g, "")
                    : "",
                  allergens: item.allergens,
                  allergenTraces: item.allergenTraces,
                  allergensVerified: !!item.allergensVerifiedAt,
                }}
              />
            </PhoneFold>
          </Card>
        )}
      </div>
      {canPurchases && (
        <div className="mt-6">
          <ProductOffers
            itemId={id}
            itemName={item.name}
            unit={item.unit}
            cmp={cmp}
            suppliers={suppliers.map((x) => ({ id: x.id, name: x.name }))}
            logos={logos}
            canManage={canOffers}
            canDelete={canDelete}
            open={openOffer}
          />
        </div>
      )}
      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_1.3fr]">
        <Card>
          <CardTitle hint={`${estName} · au ${day(todayParis())}`}>
            <span id="stock" className="scroll-mt-24">
              Stock en continu
            </span>
          </CardTitle>
          {!r || r.quantity === null ? (
            <p className="text-sm text-muted">
              {r?.uncounted
                ? "Donnée manquante : ce produit n'a pas été compté au dernier inventaire (case laissée vide). Comptez-le au prochain, avec 0 s'il n'y en a plus."
                : "Donnée manquante : aucun inventaire validé pour cet établissement."}
            </p>
          ) : (
            <dl className="grid grid-cols-[1fr_auto] gap-y-2 text-sm">
              <dt className="text-muted">Dernier inventaire{r.baseline ? ` (${day(r.baseline.date)})` : ""}</dt>
              <dd className="num text-right">
                {r.baseline ? unitCount(r.baseline.quantity, item.unit) : `0 ${item.unit} (non compté)`}
              </dd>
              <dt className="text-muted">+ Achats nets depuis</dt>
              <dd className="num text-right">{unitCount(r.purchased, item.unit)}</dd>
              {r.transferredIn.gt(0) && (
                <>
                  <dt className="text-muted">+ Transferts reçus depuis</dt>
                  <dd className="num text-right">{unitCount(r.transferredIn, item.unit)}</dd>
                </>
              )}
              {r.transferredOut.gt(0) && (
                <>
                  <dt className="text-muted">− Transferts envoyés depuis</dt>
                  <dd className="num text-right">{unitCount(r.transferredOut, item.unit)}</dd>
                </>
              )}
              <dt className="text-muted">− Pertes depuis</dt>
              <dd className="num text-right">{unitCount(r.lost, item.unit)}</dd>
              <dt className="font-semibold">= En stock</dt>
              <dd className="num text-right font-semibold">{unitCount(r.quantity, item.unit)}</dd>
              <dt className="text-muted">Valeur HT</dt>
              <dd className="num text-right">{r.value ? formatEUR(r.value) : "Donnée manquante"}</dd>
            </dl>
          )}
          <p className="mt-4 text-sm">
            Prix retenu :{" "}
            {r?.price ? (
              <>
                <span className="num font-medium">
                  {formatUnitPrice(r.price.price)} / {item.unit}
                </span>{" "}
                <span className="text-xs text-muted">
                  {r.price.source === "catalogue"
                    ? "(prix catalogue)"
                    : `(${r.price.supplier}, ${r.price.source === "pennylane" ? "facture Pennylane, " : ""}${day(r.price.date)})`}
                </span>
              </>
            ) : (
              <span data-manque="Aucun prix d'achat connu pour ce produit." className="text-muted">
                Donnée manquante
              </span>
            )}
          </p>
          {r && r.status !== "ok" && r.status !== "inconnu" && (
            <div className="mt-4">
              <Alert
                tone={r.status === "rupture" ? "danger" : "warning"}
                title={r.status === "rupture" ? "Rupture de stock" : "Sous le stock minimum"}
              >
                {r.toOrder?.gt(0)
                  ? `Commander ${unitCount(r.toOrder, item.unit)} pour revenir au stock cible.`
                  : "Définissez un stock cible pour obtenir la quantité à commander."}
              </Alert>
            </div>
          )}
          {canManage && est && r && (
            <div className="mt-6 border-t border-border pt-4">
              <h3 className="mb-3 text-body font-semibold text-fg">Seuils pour {estName}</h3>
              <SettingsForm
                compact
                establishmentId={est}
                rows={[
                  {
                    itemId: id,
                    name: item.name,
                    unit: item.unit,
                    family: item.family,
                    minStock: dec(r.minStock?.toString() ?? null),
                    targetStock: dec(r.targetStock?.toString() ?? null),
                  },
                ]}
              />
            </div>
          )}
        </Card>
        <Card>
          <CardTitle hint="Inventaires validés, factures et avoirs, pertes">Mouvements</CardTitle>
          {!moves.length ? (
            <p className="text-sm text-muted">Aucun mouvement.</p>
          ) : (
            <div className="max-h-112 overflow-auto">
              <table className={`${tableClass} ${PHONE_CARDS}`}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Mouvement</th>
                    <th>Établissement</th>
                    <th className="text-right">Quantité</th>
                  </tr>
                </thead>
                <tbody>
                  {moves.map((m, i) => (
                    <tr key={i} className={m.cancelled ? "text-muted line-through" : undefined}>
                      <td data-label="Date" className="num">
                        {day(m.date)}
                      </td>
                      <td>
                        {m.href && (isCentralPurchasing(s.user) || !isCentralPurchasingPath(m.href)) ? (
                          <Link href={m.href} className="hover:text-accent">
                            {m.label}
                          </Link>
                        ) : (
                          m.label
                        )}
                        {m.cancelled && <Badge className="ml-2">annulé</Badge>}
                      </td>
                      <td data-label="Établissement" className="text-xs text-muted">
                        {m.establishment}
                      </td>
                      <td data-label="Quantité" className="num text-right">
                        {m.kind === "inventaire" ? "= " : m.quantity.isNegative() ? "" : "+"}
                        {unitCount(m.quantity, item.unit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      {canManage && est && (
        <Card className="mt-6 max-w-2xl">
          <CardTitle>Déclarer une perte</CardTitle>
          <PhoneFold label="Remplir la déclaration">
            <LossForm
              establishments={scope.establishments}
              items={[{ id, name: item.name, unit: item.unit }]}
              reasons={LOSS_REASONS}
              defaults={{ establishmentId: est, lossDate: todayParis(), itemId: id }}
            />
          </PhoneFold>
        </Card>
      )}
    </>
  );
}
