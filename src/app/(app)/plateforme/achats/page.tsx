import { trouveMots } from "@/lib/format/sans-accent";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { BASE_ACHATS_ACTIVE } from "@/lib/purchasing/central";
import Link from "next/link";
import { listCatalog, listCatalogSuppliers, platformPurchasingRole } from "@/lib/services/platform/platform-catalog";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { SuppliersView } from "./suppliers-view";
import { listFamilyIcons } from "@/lib/services/platform/platform-family-icons";
import { familyIconName, familyKey } from "@/lib/purchasing/product-images";
import { FAMILY_ICON_CHOICES } from "@/lib/purchasing/family-icons";
import { FamilyIcons } from "./family-icons";
import { BulkFamily } from "./bulk-family";
import { createCatalogItemAction } from "./actions";
import {
  CarteImport,
  CarteTva,
  Familles,
  ItemFields,
  LigneProduit,
  Pages,
  PhotosCard,
  Recherche,
  type Lien,
  type Parametres,
} from "./produits-base";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Base Achats");
export const dynamic = "force-dynamic";

const NO_FAMILY = "Sans famille";
const PAGE_SIZE = 20;

/**
 * Base Achats commune (v0.226) : produits de départ de chaque nouvel abonné Achats, rangés par famille. Super-administrateur
 * ou responsable des achats de la plateforme (relu en base) ; « introuvable » pour tout autre compte.
 */
export default async function PlatformPurchasingPage({ searchParams }: { searchParams: Promise<Parametres> }) {
  const s = await requirePage();
  const role = await platformPurchasingRole(s.user.id);
  if (!role || !BASE_ACHATS_ACTIVE) notFound();
  const sp = await searchParams;
  const [{ items, subscribers, restaurantsPerItem }, base, chosenIcons] = await Promise.all([
    listCatalog(s.user.id),
    listCatalogSuppliers(s.user.id, undefined, sp.compte ?? null),
    listFamilyIcons(),
  ]);
  const vue = sp.vue === "fournisseurs" ? "fournisseurs" : "produits";
  const familyNames = [...new Set(items.map((i) => i.family).filter((f): f is string => !!f))];
  const q = (sp.q ?? "").trim().toLowerCase();
  const families = [...new Set(items.map((i) => i.family ?? NO_FAMILY))].sort((a, b) =>
    a === NO_FAMILY ? 1 : b === NO_FAMILY ? -1 : a.localeCompare(b, "fr"),
  );
  const matching = items.filter(
    (i) => (!q || trouveMots(`${i.name} ${i.family ?? ""}`, q)) && (sp.masques === "1" || !i.hiddenAt),
  );
  const shown = matching.filter((i) => !sp.famille || (i.family ?? NO_FAMILY) === sp.famille);
  // Catégories (familles) avec leur nombre de produits, pour naviguer d'un clic (demande du porteur, 06/12/2026).
  const perFamily = new Map<string, number>();
  for (const i of matching) perFamily.set(i.family ?? NO_FAMILY, (perFamily.get(i.family ?? NO_FAMILY) ?? 0) + 1);
  // v0.242 : 20 produits par page (demande du porteur) et un seul formulaire de modification ouvert (900 produits donnaient 12 Mo de page : le clic semblait ne rien faire).
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1));
  // « Tout afficher » (v0.315, demande du porteur du 10/12/2026) : tous les produits de la recherche ou de la famille.
  const showAll = sp.page === "tout";
  const pageRows = showAll ? shown : shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const groups = families
    .map((f) => ({ family: f, rows: pageRows.filter((i) => (i.family ?? NO_FAMILY) === f) }))
    .filter((g) => g.rows.length);
  const editing = sp.modifier ? (items.find((i) => i.id === sp.modifier) ?? null) : null;
  const link: Lien = (extra) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({
      q: sp.q,
      famille: sp.famille,
      masques: sp.masques,
      icones: sp.icones,
      page: showAll ? "tout" : page > 1 ? String(page) : undefined,
      ...extra,
    }))
      if (v) u.set(k, v);
    const qs = u.toString();
    return `/plateforme/achats${qs ? `?${qs}` : ""}`;
  };
  const pager = (where: "haut" | "bas") =>
    pages > 1 && <Pages where={where} n={shown.length} page={page} pages={pages} showAll={showAll} link={link} />;
  const hidden = items.filter((i) => i.hiddenAt).length;
  const noVat = items.filter((i) => i.vatRate === null).length;
  const stats = [
    { label: "Produits", value: items.length },
    { label: "Fournisseurs", value: base.suppliers.length },
    { label: "Prix", value: base.offers.length },
    { label: "Masqués", value: hidden + base.suppliers.filter((x) => x.hiddenAt).length },
    { label: "Abonnés Achats", value: subscribers },
  ];
  const view = (key: "produits" | "fournisseurs", label: string) => (
    <Link
      href={key === "produits" ? "/plateforme/achats" : "/plateforme/achats?vue=fournisseurs"}
      aria-current={vue === key ? "page" : undefined}
      className={
        vue === key
          ? "rounded-lg bg-surface px-3 py-1.5 text-sm font-semibold shadow-xs"
          : "rounded-lg px-3 py-1.5 text-sm font-medium text-muted hover:text-fg"
      }
    >
      {label}
    </Link>
  );
  return (
    <>
      <p className="mb-5 max-w-3xl text-sm text-muted">
        La base de départ de chaque nouvel abonné Achats : produits, fournisseurs et prix. Un ajout arrive chez tous les
        abonnés ; une modification aussi, tant que le restaurant n&apos;a pas changé ce champ ou ce prix ; une
        suppression retire chez ceux qui ne l&apos;ont jamais utilisé. Masquer : n&apos;est plus proposé aux nouveaux.
      </p>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5" data-catalog-stats>
        {stats.map((x) => (
          <div
            key={x.label}
            className="rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3 shadow-xs"
          >
            <p className="text-xs text-muted">{x.label}</p>
            <p className="num text-2xl font-semibold">{x.value}</p>
          </div>
        ))}
      </div>
      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <CarteImport />
        {vue === "produits" && (
          <Card data-catalog-new>
            <CardTitle>Ajouter un produit</CardTitle>
            <ActionForm action={createCatalogItemAction} submit="Ajouter à la base" reset>
              <ItemFields prefix="new" families={familyNames} />
            </ActionForm>
          </Card>
        )}
      </div>
      {vue === "produits" && noVat > 0 && <CarteTva noVat={noVat} />}
      {vue === "produits" && <PhotosCard />}
      <nav aria-label="Vue de la base" className="mb-4 inline-flex gap-1 rounded-xl bg-surface-2 p-1">
        {view("produits", "Produits")}
        {view("fournisseurs", "Fournisseurs et prix")}
      </nav>
      <Recherche vue={vue} sp={sp} />
      {vue === "produits" && families.length > 1 && (
        <Familles
          sp={sp}
          families={families}
          perFamily={perFamily}
          total={matching.length}
          icons={chosenIcons}
          link={link}
        />
      )}
      {vue === "produits" && sp.icones === "1" && (
        <Card className="mb-6" data-family-icons-card>
          <CardTitle hint="Touchez une icône pour la changer : elle s'affiche aussitôt chez tous les restaurants (Commander, mercuriales).">
            Icônes des familles
          </CardTitle>
          <FamilyIcons
            icons={FAMILY_ICON_CHOICES}
            families={families.map((f) => ({
              family: f,
              count: items.filter((i) => (i.family ?? NO_FAMILY) === f).length,
              icon: familyIconName(f, chosenIcons),
              chosen: !!chosenIcons[familyKey(f)],
            }))}
          />
        </Card>
      )}
      {vue === "fournisseurs" ? (
        <SuppliersView
          supplierFamilies={[...new Set(base.suppliers.map((x) => x.family).filter((f): f is string => !!f))]}
          clients={base.clients}
          suppliers={base.suppliers}
          offers={base.offers}
          restaurantsPerSupplier={base.restaurantsPerSupplier}
          items={items.map((i) => ({ name: i.name, unit: i.unit }))}
          q={q}
          showHidden={sp.masques === "1"}
          open={sp.ouvrir ?? null}
          usedBy={base.usedBy}
          account={base.clients.find((c) => c.id === sp.compte) ?? null}
        />
      ) : !groups.length ? (
        <EmptyState title={items.length ? "Aucun produit ne correspond" : "Base vide"}>
          {items.length
            ? "Changez la recherche ou la famille."
            : "Importez vos exports de produits ou ajoutez un premier produit."}
        </EmptyState>
      ) : (
        <div className="space-y-5" data-catalog-list>
          {pager("haut")}
          <BulkFamily families={familyNames} />
          {groups.map((g) => (
            <section key={g.family} data-catalog-family={g.family}>
              <h2 className="mb-2 flex items-baseline justify-between text-sm font-semibold uppercase tracking-wider text-muted">
                <span>{g.family}</span>
                <span className="text-xs text-muted">{g.rows.length}</span>
              </h2>
              <ul className="divide-y divide-border rounded-2xl border border-border bg-surface shadow-xs">
                {g.rows.map((i) => (
                  <LigneProduit
                    key={i.id}
                    i={i}
                    base={base}
                    restaurants={restaurantsPerItem.get(i.id) ?? 0}
                    editing={editing?.id === i.id}
                    families={familyNames}
                    link={link}
                  />
                ))}
              </ul>
            </section>
          ))}
          {pager("bas")}
        </div>
      )}
    </>
  );
}
