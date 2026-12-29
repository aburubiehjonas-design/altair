import { packName } from "@/lib/purchasing/count-units";
import { restaurantDuStock } from "../../commun";
import { PhoneFold } from "@/components/ui/phone-fold";
import { unitCount } from "@/lib/format/quantite";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { incomingQuantities, itemOpenOrdersText } from "@/lib/services/purchasing/supplier-usage";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { LOSS_REASONS } from "@/lib/services/purchasing/products-commun";
import { getProduct, productVocabulary } from "@/lib/services/purchasing/products";
import { productMovements } from "@/lib/services/purchasing/stocks-mouvements";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { EXPENSE_CATEGORIES } from "@/lib/finance";
import { serviceDay } from "@/lib/team/clock";
import { todayParis } from "@/lib/web/scope";
import { Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { FamilyPicker } from "../../family-picker";
import { LossForm } from "../../loss-forms";
import { recipesUsingItem } from "@/lib/services/purchasing/recipes-lecture";
import { archiveWarning } from "@/lib/recipes/archive-warning";
import { itemDisplayPhotos } from "@/lib/services/purchasing/product-photo-library";
import { productImage } from "@/lib/purchasing/product-images";
import { ProductPhoto } from "./product-photo";
import { ProductOffers } from "./product-offers";
import { offerComparison } from "@/lib/services/purchasing/supplier-offers-comparaison";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";
import { Avis, CompterEn } from "./avis";
import { FicheProduit } from "./fiche";
import { Mouvements, StockEnContinu } from "./stock";
import type { StockRow } from "@/lib/services/purchasing/stocks-niveaux";

export const metadata: Metadata = { title: "Produit" };

/** Historique des prix, impression et archivage. */
function ActionsProduit({
  canPurchases,
  id,
  s,
  est,
}: {
  canPurchases: boolean;
  id: string;
  s: Awaited<ReturnType<typeof requirePage>>;
  est: string | undefined;
}) {
  return (
    <div className="flex items-center gap-3">
      {/* Barman, « stock en lecture » : ces deux pages lui sont refusées, les boutons menaient à un refus (CMD-375). */}
      {canPurchases && (
        <Link href={`/achats/prix/${id}`} className={buttonClass("secondary", "sm")}>
          Historique des prix
        </Link>
      )}
      {(canPurchases || isCentralPurchasing(s.user)) && (
        <Link
          href={isCentralPurchasing(s.user) ? `/stocks?e=${est ?? ""}` : "/achats/mercuriales"}
          className="text-sm text-muted hover:text-fg max-sm:hidden"
        >
          ← {isCentralPurchasing(s.user) ? "Stock" : "Mercuriales"}
        </Link>
      )}
    </div>
  );
}

/** Photo du produit. */
function PhotoProduit({
  id,
  item,
  ownPhoto,
  restaurantPhoto,
  canManage,
  s,
  vocab,
  p,
  suppliers,
  canDelete,
  archiveQuestion,
  r,
  sp,
}: {
  id: string;
  item: NonNullable<Awaited<ReturnType<typeof getProduct>>>["item"];
  ownPhoto: string | null;
  restaurantPhoto: boolean;
  canManage: boolean;
  s: Awaited<ReturnType<typeof requirePage>>;
  vocab: { families: string[]; zones: string[] } | { families: never[]; zones: never[] };
  p: NonNullable<Awaited<ReturnType<typeof getProduct>>>;
  suppliers: Awaited<ReturnType<typeof listSuppliers>>;
  canDelete: boolean;
  archiveQuestion: string | null;
  r: StockRow | undefined;
  sp: Record<string, string | string[] | undefined>;
}) {
  return (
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
        <FicheProduit
          item={item}
          used={p.used}
          suppliers={suppliers.map((x) => ({ id: x.id, name: x.name }))}
          vocab={vocab}
          canDelete={canDelete}
          archiveQuestion={archiveQuestion}
          priced={!!r?.price}
          openAllergens={sp.allergenes === "1"}
        />
      )}
    </div>
  );
}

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
  const est = await restaurantDuStock(s.ctx, scope);
  const canManage = hasPermission(s.ctx, "stock.manage");
  const canPurchases = hasPermission(s.ctx, "purchases.view");
  const canOffers = hasPermission(s.ctx, "purchases.manage");
  const canDelete = await coversAllEstablishments(s.ctx);
  const openOffer = typeof sp.offre === "string" ? sp.offre : null;
  const [levels, moves, vocab, suppliers, own, cmp, logos, usedIn, incoming] = await Promise.all([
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
    est ? incomingQuantities(s.ctx, est, todayParis(), { itemId: id }) : null,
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
          await itemOpenOrdersText(s.ctx, id),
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
          item.packLabel && item.packSize
            ? `${packName(item.packLabel)} de ${unitCount(item.packSize, item.unit)}`
            : null,
          item.archivedAt ? "archivé" : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        actions={<ActionsProduit canPurchases={canPurchases} id={id} s={s} est={est} />}
      />
      <Avis item={item} cree={sp.cree === "1"} contenance={sp.contenance} />
      {canManage && <CompterEn item={item} />}
      {/* v0.357 : fiche complète, ouverte depuis Mercuriales (Produits et Références fournisseurs) ; tout se modifie ici. */}
      <PhotoProduit
        id={id}
        item={item}
        ownPhoto={ownPhoto}
        restaurantPhoto={restaurantPhoto}
        canManage={canManage}
        s={s}
        vocab={vocab}
        p={p}
        suppliers={suppliers}
        canDelete={canDelete}
        archiveQuestion={archiveQuestion}
        r={r}
        sp={sp}
      />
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
        <StockEnContinu
          item={item}
          r={r}
          est={est}
          estName={estName}
          incoming={incoming?.get(id)}
          canManage={canManage}
        />
        <Mouvements moves={moves} central={isCentralPurchasing(s.user)} achats={canPurchases} />
      </div>
      {canManage && est && (
        <Card className="mt-6 max-w-2xl">
          <CardTitle>Déclarer une perte</CardTitle>
          <PhoneFold label="Remplir la déclaration">
            <LossForm
              establishments={scope.establishments}
              items={[{ id, name: item.name, unit: item.unit }]}
              reasons={LOSS_REASONS}
              defaults={{ establishmentId: est, lossDate: serviceDay(new Date()), itemId: id }}
            />
          </PhoneFold>
        </Card>
      )}
    </>
  );
}
