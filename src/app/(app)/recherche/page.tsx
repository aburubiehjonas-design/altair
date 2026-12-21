import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { globalSearch } from "@/lib/services/core/search";
import { todayParis } from "@/lib/web/scope";
import { viewOf } from "@/lib/modules/packs";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { openSearchGroups } from "@/lib/search/visible";
import { searchPages } from "@/lib/search/pages";
import { hasPermission } from "@/lib/auth/permissions";
import { navigationFor } from "@/lib/shell/navigation";
import { categoriesFor } from "@/lib/shell/categories";
import { MODULES, isModuleStarted } from "@/lib/modules/registry";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Recherche" };

/** Recherche globale (pages du menu, clients, équipe, factures, HACCP, fournisseurs, produits, fiches, réservations, devis, demandes, documents) selon les droits. */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("dashboard.view");
  const sp = await searchParams;
  const raw = typeof sp.q === "string" ? sp.q : "";
  const found = await globalSearch(s.ctx, raw, todayParis());
  const q = found.q;
  // Audit 100/100 C-12 : les pages du menu de ce compte d'abord (même calcul que le menu : aucune page refusée).
  const central = isCentralPurchasing(s.user);
  const nav = navigationFor(s.ctx, {
    hasEmployee: false,
    preset: null,
    view: viewOf(s.org),
    centralPurchasing: central,
  });
  const console_ = s.org.isTest && s.user.platformAdmin;
  const pages = searchPages(
    categoriesFor(
      nav.personal,
      nav.modules,
      (slug) => {
        const m = MODULES.find((x) => x.slug === slug);
        return !m || isModuleStarted(m);
      },
      {
        centralPurchasing: central,
        platformConsole: console_,
        purchasingManage: hasPermission(s.ctx, "purchases.manage"),
        reglages: {
          members: hasPermission(s.ctx, "members.manage"),
          journal: hasPermission(s.ctx, "audit.view"),
          console: console_,
        },
      },
    ),
    found.q,
    (permission) => hasPermission(s.ctx, permission as Parameters<typeof hasPermission>[1]),
  );
  const groups = openSearchGroups(pages ? [pages, ...found.groups] : found.groups, viewOf(s.org), central);
  const total = groups.reduce((a, g) => a + g.items.length, 0);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR"
        title="Recherche"
        description="Une page, un nom, un produit, une facture, un frigo ou un lot : ALTAIR cherche partout où votre rôle a accès. Astuce : Ctrl K ouvre la recherche depuis n'importe quelle page."
      />
      <form method="get" action="/recherche" role="search" className="mb-6 flex gap-2">
        <label htmlFor="search-q" className="sr-only">
          Rechercher
        </label>
        <input
          id="search-q"
          name="q"
          type="search"
          defaultValue={q}
          minLength={2}
          maxLength={60}
          autoFocus
          placeholder="Ex. Lefèvre, saumon, D-2026-…"
          autoComplete="off"
          className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-surface-2 px-3 text-base sm:max-w-lg lg:h-10 lg:text-sm"
        />
        <button
          type="submit"
          className="h-11 rounded-xl bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white lg:h-10"
        >
          Rechercher
        </button>
      </form>
      {q.length < 2 ? (
        <p className="text-sm text-muted">Tapez au moins 2 caractères.</p>
      ) : total === 0 ? (
        <EmptyState title={`Aucun résultat pour « ${q} »`}>
          Vérifiez l&apos;orthographe ou essayez une partie du nom.
        </EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-search-results>
          {groups.map((g) => (
            <Card key={g.key} className="p-0" data-search-group={g.key}>
              <div className="px-4 pt-4">
                <CardTitle hint={g.items.length >= 6 ? "6 premiers résultats" : undefined}>{g.label}</CardTitle>
              </div>
              <ul className="divide-y divide-border">
                {g.items.map((it) => (
                  <li key={it.id}>
                    <Link href={it.href} className="block px-4 py-2.5 hover:bg-surface-2">
                      <span className="block truncate text-sm font-medium">{it.title}</span>
                      {it.detail && <span className="block truncate text-xs text-muted">{it.detail}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
