import { closeNames, searchRank } from "@/lib/purchasing/product-search";
import { familyKey } from "@/lib/purchasing/product-images";
import { listFamilyIcons } from "@/lib/services/platform/platform-family-icons";
import { listFamilySettings } from "@/lib/services/purchasing/purchase-families";
import { orderFamilies } from "@/lib/purchasing/family-settings";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { listAllOffers } from "@/lib/services/purchasing/supplier-offers-lecture";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";
import { itemDisplayPhotos } from "@/lib/services/purchasing/product-photo-library";
import { offerHiddenRestaurants, platformPurchasingRole } from "@/lib/services/platform/platform-catalog";
import { productsWithoutVat } from "@/lib/services/purchasing/product-vat-fill";
import { param } from "@/lib/web/params";
import { groupBy } from "@/lib/cache/memo";
import { ALL_MAX, PAGE, shownLines } from "@/lib/purchasing/mercuriale-pages";

/** Page Mercuriales : tout ce qu'elle affiche, lu une seule fois. */
export async function mercurialesData(
  s: Awaited<ReturnType<typeof requirePage>>,
  searchParams: Promise<Record<string, string | string[] | undefined>>,
) {
  // Tour 15 (v0.872) : « ?q=a&q=b » donnait un tableau et « .trim() » plantait ; un seul texte par paramètre.
  const sp = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, param(v) || undefined])) as {
    vue?: string;
    q?: string;
    fournisseur?: string;
    famille?: string;
    page?: string;
    tva?: string;
  };
  const view = sp.vue === "references" ? "references" : "produits";
  const q = (sp.q ?? "").trim();
  const canImport = hasPermission(s.ctx, "stock.manage");
  const [offers, suppliers, logos, own, familyIcons, familySettings, noVat] = await Promise.all([
    listAllOffers(s.ctx),
    listSuppliers(s.ctx),
    suppliersWithLogo(s.ctx),
    itemDisplayPhotos(s.ctx),
    listFamilyIcons(),
    listFamilySettings(s.ctx),
    canImport ? productsWithoutVat(s.ctx) : null,
  ]);
  const per = (label: string) => label.replace(/^par /, "/ ");
  const canProduct = hasPermission(s.ctx, "stock.view");
  const canDelete = hasPermission(s.ctx, "purchases.manage");
  // Toute la mercuriale, ou un produit chez tous ses fournisseurs : ce que tous les établissements utilisent (C13-015).
  const canDeleteShared = canDelete && (await coversAllEstablishments(s.ctx));
  // Même droit que l'écran Catégories (stock.manage ou purchases.manage) : le crayon n'était montré qu'avec stock.manage.
  const canEditCategories = canImport || canDelete;
  const chosen = sp.fournisseur ? suppliers.find((x) => x.id === sp.fournisseur) : undefined;
  const chosenCount = chosen ? offers.filter((o) => o.offer.supplierId === chosen.id).length : 0;
  const blankOnly = sp.tva === "aucune";
  const found = (o: (typeof offers)[number]) =>
    searchRank(
      o.itemName,
      `${o.supplierName} ${o.offer.supplierRef ?? ""} ${o.offer.label ?? ""} ${o.family ?? ""}`,
      q,
    ) !== null;
  const close =
    q && !offers.some(found)
      ? closeNames(
          offers.map((o) => o.itemName),
          q,
        )
      : null;
  const matching = offers
    .filter(
      (o) =>
        (!blankOnly || o.vatRate === null) &&
        (!sp.fournisseur || o.offer.supplierId === sp.fournisseur) &&
        (!q || (close ? close.has(o.itemName) : found(o))),
    )
    // Recherche par début de mot, comme Commander ; les produits dont le nom commence par la saisie d'abord.
    .sort(
      (a, b) =>
        (q ? (searchRank(a.itemName, null, q) === 0 ? 0 : 1) : 0) -
        (q ? (searchRank(b.itemName, null, q) === 0 ? 0 : 1) : 0),
    );
  // Catégories (v0.257) : les familles des produits, comme dans Commander ; « Autres » pour ceux qui n'en ont pas.
  const famOf = (f: string | null) => f ?? "Autres";
  const famCount = new Map<string, Set<string>>();
  for (const r of matching) {
    const k = famOf(r.family);
    const set = famCount.get(k) ?? new Set<string>();
    set.add(view === "produits" ? r.offer.itemId : r.offer.id);
    famCount.set(k, set);
  }
  // Ordre choisi par le restaurant (v0.356), puis alphabétique ; « Autres » toujours à la fin.
  const families = orderFamilies([...famCount.keys()], familySettings);
  const famille = sp.famille && famCount.has(sp.famille) ? sp.famille : null;
  const rows = famille ? matching.filter((r) => famOf(r.family) === famille) : matching;
  const byItem = new Map<string, typeof rows>();
  for (const r of rows) {
    const l = byItem.get(r.offer.itemId);
    if (l) l.push(r);
    else byItem.set(r.offer.itemId, [r]);
  }
  // Toutes les offres du produit, même celles que la recherche ou le fournisseur choisi laisse de côté (CMD-366).
  const allByItem = groupBy(offers, (o) => o.offer.itemId);
  const products = [...byItem.values()].map((list) => {
    const sorted = [...list].sort(
      (a, b) =>
        Number(!!a.offer.hiddenAt) - Number(!!b.offer.hiddenAt) ||
        (a.normalized && b.normalized ? a.normalized.comparedTo(b.normalized) : a.normalized ? -1 : 1),
    );
    const every = allByItem.get(sorted[0]!.offer.itemId) ?? list;
    return { best: sorted[0]!, count: every.length, hidden: every.filter((x) => x.offer.hiddenAt).length };
  });
  /** Des offres sont écartées : le prix montré n'est pas forcément le meilleur du produit. */
  const partial = products.some((p) => p.count > byItem.get(p.best.offer.itemId)!.length);
  const total = view === "produits" ? products.length : rows.length;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const current = Math.min(Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1), pages);
  // « Tout afficher » (v0.315, demande du porteur) : toutes les lignes sur une seule page.
  const showAll = sp.page === "tout";
  const pageProducts = shownLines(products, showAll ? "tout" : current);
  const pageRows = shownLines(rows, showAll ? "tout" : current);
  /** Lignes que « Tout afficher » laisse aux pages, au filtre ou à l'export. */
  const beyond = showAll ? Math.max(0, total - ALL_MAX) : 0;
  // Masquer par restaurant (v0.262) : pour un prix venu de la Base Achats, l'administration choisit les restaurants concernés.
  const baseIds =
    view === "references" && canDelete
      ? pageRows.map((r) => r.offer.platformOfferId).filter((x): x is string => !!x)
      : [];
  const perRestaurant =
    baseIds.length && (await platformPurchasingRole(s.user.id))
      ? await offerHiddenRestaurants(s.user.id, baseIds)
      : null;
  const link = (o: { vue?: string; famille?: string | null; page?: number | "tout" }) => {
    const u = new URLSearchParams();
    const v = o.vue ?? view;
    if (v === "references") u.set("vue", "references");
    if (sp.fournisseur) u.set("fournisseur", sp.fournisseur);
    if (sp.q) u.set("q", sp.q);
    if (blankOnly) u.set("tva", "aucune");
    const f = o.famille === undefined ? famille : o.famille;
    if (f) u.set("famille", f);
    if (o.page === "tout" || (o.page && o.page > 1)) u.set("page", String(o.page));
    const qs = u.toString();
    return `/achats/mercuriales${qs ? `?${qs}` : ""}`;
  };
  const href = (v: string) => link({ vue: v, famille: null });
  // Actions en lot (v0.425) : onglet Références, pour qui peut masquer/supprimer ou ranger les produits.
  const bulk = view === "references" && (canDelete || canEditCategories);
  const famByKey = new Map<string, string>();
  for (const f of [...Object.values(familySettings).map((x) => x.family), ...offers.map((o) => o.family)])
    if (f && !famByKey.has(familyKey(f))) famByKey.set(familyKey(f), f);
  const bulkFamilies = orderFamilies([...famByKey.values()], familySettings).filter((f) => f !== "Autres");
  return {
    beyond,
    blankOnly,
    bulk,
    bulkFamilies,
    byItem,
    canDelete,
    canDeleteShared,
    canEditCategories,
    canImport,
    canProduct,
    chosen,
    chosenCount,
    current,
    famCount,
    families,
    famille,
    familyIcons,
    familySettings,
    href,
    link,
    logos,
    matching,
    close,
    noVat,
    offers,
    own,
    pageProducts,
    pageRows,
    pages,
    partial,
    per,
    perRestaurant,
    rows,
    showAll,
    sp,
    suppliers,
    view,
  } as const;
}
export type MercurialesData = Awaited<ReturnType<typeof mercurialesData>>;
