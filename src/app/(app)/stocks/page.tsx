import { trouveMots } from "@/lib/format/sans-accent";
import { closeNames, closeNote } from "@/lib/purchasing/product-search";
import { requireCentralPurchasingPage } from "@/lib/purchasing/central-guard";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { itemDisplayPhotos } from "@/lib/services/purchasing/product-photo-library";
import { Download, Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { productVocabulary } from "@/lib/services/purchasing/products";
import { todayParis } from "@/lib/web/scope";
import { Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { Pager } from "@/components/ui/pager";
import { loadScope } from "../scope-data";
import { ChiffresDuStock } from "./chiffres";
import { day, STALE_DAYS } from "./commun";
import { FiltresDuStock } from "./filtres";
import { TableauDuStock } from "./tableau";

export const metadata: Metadata = { title: "Stock" };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
/** Produits par page : 210 lignes faisaient 15 600 px au téléphone (C03-022). */
const PAGE = 30;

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
  const matches = (r: (typeof all)[number]) =>
    trouveMots(`${r.item.name} ${r.item.supplierRef ?? ""}`, q) || (r.item.barcode ?? "") === q.replace(/\s/g, "");
  const close =
    q && !all.some(matches)
      ? closeNames(
          all.map((r) => r.item.name),
          q,
        )
      : null;
  const rows = all.filter(
    (r) =>
      (!q || (close ? close.has(r.item.name) : matches(r))) &&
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
  const uncounted = all.filter((r) => r.uncounted).length;
  const noInventory = all.length > 0 && !known.length && !uncounted;
  // Colonne vide sur chaque ligne tant qu'aucun seuil n'est réglé : elle revient au premier (C03-254).
  const withLevels = all.some((r) => r.minStock || r.targetStock);
  const exportQs = new URLSearchParams({ e: est }).toString();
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
      <ChiffresDuStock all={all} known={known} uncounted={uncounted} />
      <Card>
        <FiltresDuStock
          establishments={scope.establishments}
          est={est}
          q={one("q")}
          fam={fam}
          zone={zone}
          view={view}
          vocab={vocab}
        />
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
        {close && rows.length > 0 && (
          <p role="status" className="mb-3 text-sm text-warning" data-close-names>
            {closeNote(one("q"))}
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
            <TableauDuStock est={est} rows={shown} own={own} noInventory={noInventory} withLevels={withLevels} />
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
