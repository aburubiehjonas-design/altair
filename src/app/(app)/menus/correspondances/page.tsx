import { Ensuite } from "@/components/ui/ensuite";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import { droitManquant } from "@/lib/auth/droits-des-pages";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { addDays, type Period } from "@/lib/finance";
import { listProductMappings, listSoldProducts } from "@/lib/services/purchasing/sales-recipes";
import { listRecipes } from "@/lib/services/purchasing/recipes-lecture";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { loadScope } from "../../scope-data";
import { matchSoldProductsByName } from "@/lib/finance/sales-name-match";
import { MemeNom, NonCalculables, SansFiche } from "./a-relier";
import { Filtres } from "./filtres";
import { Liste } from "./liste";

export const metadata: Metadata = { title: "Ventes ↔ fiches" };

export default async function MappingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("recipes.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const today = todayParis();
  const period: Period = sp.from || sp.to ? scope.period : { from: addDays(today, -90), to: today };
  const canEdit = hasPermission(s.ctx, "recipes.manage");
  const orgWide = s.ctx.establishmentIds === null;
  const canMap = canEdit && orgWide;
  const [sold, mappings, recipes] = await Promise.all([
    listSoldProducts(s.ctx, scope.establishmentIds, period),
    listProductMappings(s.ctx),
    listRecipes(s.ctx),
  ]);
  const unmapped = sold.rows.filter((r) => r.state === "unmapped");
  const failed = sold.rows.filter((r) => r.state === "failed");
  // Liaison par le nom (20/12/2026) : même nom en caisse et sur la fiche, une seule fiche possible.
  const byName = matchSoldProductsByName(
    unmapped,
    recipes.map((r) => ({ id: r.recipe.id, name: r.recipe.name, course: r.recipe.course })),
  );
  const recipeOptions = recipes
    .filter((r) => r.recipe.course !== "preparation")
    .concat(recipes.filter((r) => r.recipe.course === "preparation"))
    .map((r) => ({
      id: r.recipe.id,
      name: r.recipe.course === "preparation" ? `${r.recipe.name} (préparation)` : r.recipe.name,
    }));
  return (
    <>
      <PageHeader
        eyebrow="Fiches techniques"
        title="Ventes ↔ fiches"
        description="Dites à ALTAIR quelle fiche technique correspond à chaque produit vendu en caisse. Il peut alors calculer ce qui sort du stock et comparer vos plats. Les ventes passées en profitent aussi ; aucune vente n'est modifiée."
      />
      {(!canEdit || !orgWide) && (
        <div className="mb-4">
          <Alert
            tone="info"
            title={
              canEdit
                ? "Les correspondances valent pour toute l'organisation : seuls les membres sans restriction d'établissement peuvent les modifier."
                : "Votre rôle permet la consultation des correspondances, pas leur modification."
            }
          />
        </div>
      )}
      {!sold.showAmounts && (
        <p className="mb-4 text-xs text-muted">
          Montants de vente non affichés : votre rôle ne donne pas accès au chiffre d&apos;affaires. Les quantités
          vendues restent visibles.
        </p>
      )}

      <Filtres establishments={scope.establishments} selection={scope.selection} period={period} />

      <h2 className="sr-only">Couverture des ventes</h2>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <FigureCard figure={sold.coverage} />
        <article className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
          <h3 className="text-xs font-medium text-muted">Produits vendus sans fiche</h3>
          {sold.hasV2 ? (
            <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">{unmapped.length}</p>
          ) : (
            <p className="mt-2 text-sm font-semibold text-muted">Donnée manquante</p>
          )}
          <p className="mt-2 text-xs text-muted">Sur la période, ventes détaillées par produit</p>
        </article>
        <article className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
          <h3 className="text-xs font-medium text-muted">Correspondances</h3>
          <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">{mappings.length}</p>
          <p className="mt-2 text-xs text-muted">
            Pour toute l&apos;organisation, dont {mappings.filter((m) => m.ignored).length} hors stock
          </p>
        </article>
      </div>

      {!sold.hasV2 ? (
        <Card>
          <EmptyState
            title="Aucune vente avec produit et quantité"
            action={
              s.tablet || !hasPermission(s.ctx, "sales.view") ? undefined : (
                <LienIci href="/ventes" className={buttonClass("secondary", "sm")}>
                  Importer des ventes
                </LienIci>
              )
            }
          >
            Vos ventes importées donnent un total, sans le détail des plats. Importez un fichier avec une colonne «
            produit » et une colonne « quantite » (modèle à télécharger dans Ventes) pour relier chaque plat à sa fiche.
          </EmptyState>
        </Card>
      ) : (
        <>
          {byName.length > 0 && <MemeNom byName={byName} canMap={canMap} selection={scope.selection} period={period} />}
          <SansFiche
            canCreate={!droitManquant(s.ctx, "/menus/nouvelle")}
            unmapped={unmapped}
            showAmounts={sold.showAmounts}
            canMap={canMap}
            recipes={recipeOptions}
          />
        </>
      )}

      {failed.length > 0 && <NonCalculables failed={failed} />}

      <Ensuite telephone>
        <Liste mappings={mappings} rows={sold.rows} period={period} canMap={canMap} recipes={recipeOptions} />
      </Ensuite>
    </>
  );
}
