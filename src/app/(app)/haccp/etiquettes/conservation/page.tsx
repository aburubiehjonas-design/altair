import { sansAccent } from "@/lib/format/sans-accent";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { sansFicheTechnique } from "@/lib/haccp/hors-pack";
import { viewOf } from "@/lib/modules/packs";
import { hasPermission } from "@/lib/auth/permissions";
import { shelfLifeSettings } from "@/lib/services/haccp/kitchen-labels";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { ShelfList } from "./shelf-row";

export const metadata: Metadata = { title: "Durées de conservation" };
export default async function ShelfLifePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const s = await requirePage("haccp.view");
  const dansAppli = !!storeAppFromUserAgent((await headers()).get("user-agent"));
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const data = await shelfLifeSettings(s.ctx);
  const match = (n: string) => !q || sansAccent(n).includes(sansAccent(q));
  const recipes = data.recipes.filter((r) => match(r.name)),
    items = data.items.filter((i) => match(i.name));
  // En cuisine (lecture seule), les durées renseignées d'abord : elles se perdaient parmi des centaines de « Donnée manquante ».
  if (!canManage) {
    recipes.sort((a, b) => Number(!!b.shelfLifeDays) - Number(!!a.shelfLifeDays));
    items.sort((a, b) => Number(!!b.openedShelfLifeDays) - Number(!!a.openedShelfLifeDays));
  }
  const back = `/haccp/etiquettes${typeof sp.e === "string" ? `?e=${encodeURIComponent(sp.e)}` : ""}`;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Durées de conservation"
        description="Décidées par votre équipe (analyse des dangers, tests de vieillissement) : ALTAIR les reprend sur chaque étiquette et calcule la DLC. Laissez vide pour la saisir à chaque impression."
        actions={
          <Link
            href={back}
            className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
          >
            Retour aux étiquettes
          </Link>
        }
      />
      <form method="get" className="mb-4 flex max-w-xl gap-2" role="search">
        {typeof sp.e === "string" && <input type="hidden" name="e" value={sp.e} />}
        <input
          name="q"
          defaultValue={q}
          maxLength={60}
          aria-label="Rechercher une fiche ou un produit"
          placeholder="Fiche ou produit…"
          className="h-11 min-w-0 flex-1 rounded-btn border border-border px-3 text-sm text-fg"
        />
        <button
          type="submit"
          className="h-11 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
        >
          Rechercher
        </button>
      </form>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2 xl:grid-rows-[auto_1fr] xl:items-start">
        <Card className="min-w-0">
          <CardTitle
            hint={`${data.recipes.filter((r) => r.shelfLifeDays).length} / ${data.recipes.length} renseignées`}
          >
            Préparations maison (après fabrication)
          </CardTitle>
          {!recipes.length ? (
            <EmptyState title="Aucune fiche technique">
              {sansFicheTechnique(viewOf(s.org!), !s.tablet && hasPermission(s.ctx, "recipes.manage"), dansAppli)}
            </EmptyState>
          ) : (
            <ShelfList
              target="recipe"
              rows={recipes.map((r) => [r.id, r.name, r.shelfLifeDays, r.storageNote])}
              canManage={canManage}
            />
          )}
        </Card>
        <Card className="min-w-0 xl:col-start-2 xl:row-span-2 xl:row-start-1">
          <CardTitle
            hint={`${data.items.filter((i) => i.openedShelfLifeDays).length} / ${data.items.length} renseignés`}
          >
            Produits entamés (après ouverture)
          </CardTitle>
          {!items.length ? (
            <EmptyState title="Aucun produit">Les produits viennent de vos factures d&apos;achat.</EmptyState>
          ) : (
            <ShelfList
              target="item"
              rows={items.map((i) => [i.id, i.name, i.openedShelfLifeDays])}
              canManage={canManage}
            />
          )}
          <p className="mt-3 text-xs leading-relaxed text-muted">
            La date après ouverture n&apos;est jamais imprimée au-delà de la date d&apos;origine (DLC ou DDM) indiquée à
            l&apos;ouverture. Respectez aussi la mention du fabricant («&nbsp;à consommer dans les X jours après
            ouverture »).
          </p>
        </Card>
        <Card className="min-w-0" id="decongelation">
          <CardTitle
            hint={`${data.items.filter((i) => i.thawedShelfLifeDays).length} / ${data.items.length} renseignés`}
          >
            Produits décongelés (après mise en décongélation)
          </CardTitle>
          {!items.length ? (
            <EmptyState title="Aucun produit">Les produits viennent de vos factures d&apos;achat.</EmptyState>
          ) : (
            <ShelfList
              target="thaw"
              rows={[...items]
                .sort((a, b) => Number(!!b.thawedShelfLifeDays) - Number(!!a.thawedShelfLifeDays))
                .map((i) => [i.id, i.name, i.thawedShelfLifeDays])}
              canManage={canManage}
            />
          )}
          <p className="mt-3 text-xs leading-relaxed text-muted">
            Décongélation au froid (0 à +4&nbsp;°C), jamais à température ambiante&nbsp;; un produit décongelé ne se
            recongèle jamais. Respectez la mention du fabricant si elle existe («&nbsp;après décongélation, à consommer
            dans les X jours&nbsp;»).
          </p>
        </Card>
      </div>
    </>
  );
}
