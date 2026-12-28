import { closeNames, closeNote, searchRank } from "@/lib/purchasing/product-search";
import type { Metadata } from "next";
import Link from "next/link";
import { Download, Plus, Upload } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listSupplierFamilies, listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { NO_FAMILY, groupByFamily } from "@/lib/purchasing/supplier-families";
import { Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { SupplierForm } from "./supplier-form";
import { SupplierSelectList } from "./supplier-select";
import { supplierRatings } from "@/lib/services/purchasing/supplier-rating";
import { listEstablishments } from "@/lib/services/account/structure";
import { suppliersWithLogo, supplierReferenceCounts } from "@/lib/services/purchasing/supplier-directory";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { todayParis } from "@/lib/web/scope";
import { platformPurchasingRole, supplierHiddenRestaurants } from "@/lib/services/platform/platform-catalog";
import { param } from "@/lib/web/params";
import { CarteFournisseur } from "./carte";
import { Planning } from "./planning";
import { Familles, Recherche } from "./recherche";

export const metadata: Metadata = { title: "Fournisseurs" };

export default async function SuppliersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  // Tour 15 (v0.872) : « ?q=a&q=b » donnait un tableau et « .trim() » plantait ; un seul texte par paramètre.
  const sp = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, param(v) || undefined])) as {
    archives?: string;
    vue?: string;
    q?: string;
    nouveau?: string;
    famille?: string;
  };
  const showArchived = sp.archives === "1";
  const view = sp.vue === "planning" ? "planning" : "panel";
  const q = (sp.q ?? "").trim();
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const [all, logos, refs, ratings, families] = await Promise.all([
    listSuppliers(s.ctx, { includeArchived: showArchived }),
    suppliersWithLogo(s.ctx),
    supplierReferenceCounts(s.ctx),
    listEstablishments(s.ctx).then((e) =>
      supplierRatings(
        s.ctx,
        e.map((r) => r.e.id),
        todayParis(),
      ),
    ),
    canManage ? listSupplierFamilies(s.ctx) : Promise.resolve([] as string[]),
  ]);
  // Recherche par début de mot, comme Commander (« B » → noms avec un mot en B) ; ceux dont le nom commence par la saisie d'abord.
  const exact = q
    ? all
        .map((x) => ({
          x,
          r: searchRank(x.name, `${x.city ?? ""} ${x.siret ?? ""} ${x.family ?? ""} ${x.contactName ?? ""}`, q),
        }))
        .filter((v) => v.r !== null)
        .sort((a, b) => a.r! - b.r!)
        .map((v) => v.x)
    : all;
  const close =
    q && !exact.length
      ? closeNames(
          all.map((x) => x.name),
          q,
        )
      : null;
  const searched = close ? all.filter((x) => close.has(x.name)) : exact;
  // Familles (v0.362) : pastilles pour n'afficher qu'une famille, puis sections repliables.
  const byFamily = groupByFamily(searched);
  const famille = view === "panel" && sp.famille && byFamily.some((g) => g.family === sp.famille) ? sp.famille : null;
  const suppliers = famille ? searched.filter((x) => (x.family?.trim() || NO_FAMILY) === famille) : searched;
  const famHref = (f: string | null, archives = showArchived) => {
    const u = new URLSearchParams();
    if (sp.q) u.set("q", sp.q);
    if (archives) u.set("archives", "1");
    if (f) u.set("famille", f);
    const qs = u.toString();
    return qs ? `/fournisseurs?${qs}` : "/fournisseurs";
  };
  // Masquer par restaurant (v0.288) : pour un fournisseur venu de la Base Achats, l'administration choisit les restaurants concernés.
  const baseIds =
    view === "panel" && canManage ? suppliers.map((x) => x.platformSupplierId).filter((x): x is string => !!x) : [];
  const perRestaurant =
    baseIds.length && (await platformPurchasingRole(s.user.id))
      ? await supplierHiddenRestaurants(s.user.id, baseIds)
      : null;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Fournisseurs"
        actions={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              {all.some((x) => !x.archivedAt && !x.deletedAt) && (
                // v0.517 : un fichier .zip à importer dans un autre établissement (nouveau restaurant du groupe).
                <a
                  href="/fournisseurs/exporter"
                  download
                  data-suppliers-export
                  title="Fiches, planning, logos, produits et prix, pour un autre établissement"
                  className={buttonClass("secondary", "sm") + " h-10"}
                >
                  <Download className="h-4 w-4" /> Exporter
                </a>
              )}
              <Link
                href="/fournisseurs/importer"
                data-suppliers-import
                className={buttonClass("secondary", "sm") + " h-10"}
              >
                <Upload className="h-4 w-4" /> Importer
              </Link>
              <Link href="/fournisseurs?nouveau=1#nouveau" className={buttonClass("primary", "sm") + " h-10"}>
                <Plus className="h-4 w-4" /> Nouveau fournisseur
              </Link>
            </div>
          ) : undefined
        }
      />
      <StatusTabs
        label="Vue"
        active={view}
        items={[
          { key: "panel", label: "Les fournisseurs", count: all.length, href: "/fournisseurs" },
          { key: "planning", label: "Le planning", href: "/fournisseurs?vue=planning" },
        ]}
      />
      {canManage && sp.nouveau === "1" && (
        <Card className="mb-6" id="nouveau">
          <CardTitle
            action={
              <Link href="/fournisseurs" className="text-xs text-muted hover:text-fg">
                Fermer
              </Link>
            }
          >
            Nouveau fournisseur
          </CardTitle>
          <SupplierForm families={families} />
        </Card>
      )}
      {view === "panel" && (
        <Recherche famille={famille} showArchived={showArchived} archivesHref={famHref(famille, !showArchived)} />
      )}
      {view === "panel" && byFamily.length > 1 && (
        <Familles byFamily={byFamily} total={searched.length} famille={famille} famHref={famHref} />
      )}
      {close && suppliers.length > 0 && (
        <p role="status" className="mb-3 text-sm text-warning" data-close-names>
          {closeNote(q)}
        </p>
      )}
      {!suppliers.length ? (
        <EmptyState
          title={q ? `Aucun fournisseur trouvé pour « ${q} »` : "Aucun fournisseur"}
          action={
            canManage ? (
              <Link href="/fournisseurs?nouveau=1#nouveau" className={buttonClass("secondary", "sm")}>
                Créer un fournisseur
              </Link>
            ) : undefined
          }
        >
          {q ? (
            <Link href={view === "planning" ? "/fournisseurs?vue=planning" : "/fournisseurs"} className="underline">
              Voir tous les fournisseurs
            </Link>
          ) : (
            "Tapez son nom : ALTAIR retrouve son SIRET et son adresse dans l'annuaire des entreprises."
          )}
        </EmptyState>
      ) : view === "panel" ? (
        <SupplierSelectList
          canManage={canManage}
          families={families}
          groups={groupByFamily(suppliers).map((g) => ({
            family: g.family,
            items: g.rows.map((x) => ({
              id: x.id,
              name: x.name,
              card: (
                <CarteFournisseur
                  x={x}
                  logo={logos.get(x.id) ?? null}
                  refs={refs.get(x.id)}
                  rating={ratings.get(x.id)}
                  perRestaurant={perRestaurant}
                />
              ),
            })),
          }))}
        />
      ) : (
        <Planning suppliers={suppliers} logos={logos} canManage={canManage} />
      )}
    </>
  );
}
