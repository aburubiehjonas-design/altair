import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { shelfLifeSettings } from "@/lib/services/haccp/kitchen-labels";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { ShelfRow } from "./shelf-row";

export const metadata: Metadata = { title: "Durées de conservation" };
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export default async function ShelfLifePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const s = await requirePage("haccp.view");
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const data = await shelfLifeSettings(s.ctx);
  const match = (n: string) => !q || fold(n).includes(fold(q));
  const recipes = data.recipes.filter((r) => match(r.name)),
    items = data.items.filter((i) => match(i.name));
  const back = `/haccp/etiquettes${typeof sp.e === "string" ? `?e=${encodeURIComponent(sp.e)}` : ""}`;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Durées de conservation"
        description="Décidées par votre équipe (analyse des dangers, tests de vieillissement) : ALTAIR les reprend sur chaque étiquette et calcule la DLC. Laissez vide pour la saisir à chaque impression."
        actions={
          <Link href={back} className="text-sm font-medium text-muted hover:text-fg">
            ← Étiquettes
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
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card className="min-w-0">
          <CardTitle
            hint={`${data.recipes.filter((r) => r.shelfLifeDays).length} / ${data.recipes.length} renseignées`}
          >
            Préparations maison (après fabrication)
          </CardTitle>
          {!recipes.length ? (
            <EmptyState title="Aucune fiche technique">Créez vos fiches dans Menus.</EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {recipes.map((r) => (
                <ShelfRow
                  key={r.id}
                  target="recipe"
                  id={r.id}
                  name={r.name}
                  days={r.shelfLifeDays}
                  storageNote={r.storageNote}
                  canManage={canManage}
                />
              ))}
            </ul>
          )}
        </Card>
        <Card className="min-w-0">
          <CardTitle
            hint={`${data.items.filter((i) => i.openedShelfLifeDays).length} / ${data.items.length} renseignés`}
          >
            Produits entamés (après ouverture)
          </CardTitle>
          {!items.length ? (
            <EmptyState title="Aucun produit">Les produits viennent de vos factures d&apos;achat.</EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((i) => (
                <ShelfRow
                  key={i.id}
                  target="item"
                  id={i.id}
                  name={i.name}
                  days={i.openedShelfLifeDays}
                  canManage={canManage}
                />
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs leading-relaxed text-muted">
            La date après ouverture n&apos;est jamais imprimée au-delà de la date d&apos;origine (DLC ou DDM) indiquée à
            l&apos;ouverture. Respectez aussi la mention du fabricant (« à consommer dans les X jours après ouverture
            »).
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
            <ul className="divide-y divide-border">
              {[...items]
                .sort((a, b) => Number(!!b.thawedShelfLifeDays) - Number(!!a.thawedShelfLifeDays))
                .map((i) => (
                  <ShelfRow
                    key={i.id}
                    target="thaw"
                    id={i.id}
                    name={i.name}
                    days={i.thawedShelfLifeDays}
                    canManage={canManage}
                  />
                ))}
            </ul>
          )}
          <p className="mt-3 text-xs leading-relaxed text-muted">
            Décongélation au froid (0 à +4 °C), jamais à température ambiante ; un produit décongelé ne se recongèle
            jamais. Respectez la mention du fabricant si elle existe (« après décongélation, à consommer dans les X
            jours »).
          </p>
        </Card>
      </div>
    </>
  );
}
