import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { canSearch } from "@/lib/shell/navigation";
import { requirePage } from "@/lib/auth/session";
import { SEARCH_LIMIT, globalSearch, searchFamily } from "@/lib/services/core/search";
import { searchSuggestion } from "@/lib/services/core/search-suggest";
import { logged } from "@/lib/fallback";
import { pluriel } from "@/lib/format/pluriel";
import { todayParis } from "@/lib/web/scope";
import { db } from "@/lib/db/pool";
import { viewOf } from "@/lib/modules/packs";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { openSearchGroups } from "@/lib/search/visible";
import { searchPages } from "@/lib/search/pages";
import { isQuestion } from "@/lib/search/phrase";
import { peutDemander } from "@/lib/ialtair/droits";
import { helpGroup, missingAnswer } from "@/lib/help";
import { guidesOf } from "@/lib/help/access";
import { searchSettings, withSettings } from "@/lib/shell/settings-index";
import { menuCategories, settingEntries } from "../menu-categories";
import { hasPermission } from "@/lib/auth/permissions";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Recherche" };

/** Recherche globale (pages du menu, clients, équipe, factures, HACCP, fournisseurs, produits, fiches, réservations, devis, demandes, documents) selon les droits. */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (s.tablet || !canSearch(s.ctx)) redirect("/acces-refuse?permission=dashboard.view");
  const sp = await searchParams;
  const raw = typeof sp.q === "string" ? sp.q : "";
  // « Voir tous » (tour 5) : une seule famille, jusqu'à 100 résultats.
  const family = searchFamily(sp.famille);
  const found = await globalSearch(s.ctx, raw, todayParis(), db, family);
  const q = found.q;
  // Audit 100/100 C-12 : les pages du menu de ce compte d'abord (même calcul que le menu : aucune page refusée).
  const central = isCentralPurchasing(s.user);
  const pages = family
    ? null
    : searchPages(menuCategories(s), found.q, (permission) =>
        hasPermission(s.ctx, permission as Parameters<typeof hasPermission>[1]),
      );
  const help = family ? null : helpGroup(found.q, await guidesOf(s));
  const groups = openSearchGroups(
    family
      ? found.groups
      : [
          ...withSettings(pages, searchSettings(settingEntries(s), found.q), found.groups, found.q),
          ...(help ? [help] : []),
        ],
    viewOf(s.org),
    central,
  );
  const total = groups.reduce((a, g) => a + g.items.length, 0);
  const more = groups.some((g) => g.more);
  const suggestion =
    // Un guide d'aide qui ressemble au mot tapé n'est pas une réponse : la proposition reste utile.
    groups.some((g) => g.key !== help?.key) || q.length < 2 || found.incomplete
      ? null
      : await searchSuggestion(s.ctx, q, todayParis()).catch(logged("recherche-proposition", null));
  const didYouMean = suggestion && (
    <span className="mb-2 block text-base text-fg" data-search-suggestion>
      Vouliez-vous dire{" "}
      <Link
        href={`/recherche?${new URLSearchParams({ q: suggestion })}`}
        className="inline-flex min-h-11 items-center font-semibold text-accent underline underline-offset-2 sm:min-h-6"
      >
        {suggestion}
      </Link>{" "}
      ?
    </span>
  );
  const missing = family ? null : missingAnswer(q);
  // « Combien j'ai vendu hier ? » : la recherche ouvre une page, IA.LTAIR donne le chiffre.
  const ask = !family && isQuestion(q) && !s.tablet && peutDemander(s.ctx) && (
    <p className="mb-3">
      <Link
        href={`/ialtair?${new URLSearchParams({ q })}`}
        className="inline-flex min-h-11 items-center text-sm font-semibold text-accent underline underline-offset-2 sm:min-h-8"
        data-search-ask
      >
        Poser cette question à IA.LTAIR
      </Link>
    </p>
  );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR"
        title="Recherche"
        description="Une page, un réglage, un nom, un produit, une facture ou un lot."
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
      {/* Tour 5 pages communes (v0.786) : l'astuce clavier seulement là où il y a un clavier, la description tient en
          entier au téléphone. */}
      <p className="-mt-4 mb-6 hidden text-xs text-muted lg:block">
        Astuce : Ctrl K (ou ⌘ K) ouvre la recherche depuis n&apos;importe quelle page.
      </p>
      {found.incomplete && (
        <div className="mb-4" data-search-incomplete>
          <Alert tone="warning" title="Résultats incomplets">
            Une partie de la recherche n&apos;a pas répondu. Relancez-la dans un instant.
          </Alert>
        </div>
      )}
      {ask}
      {missing && (
        <div className="mb-4" data-search-missing>
          <Alert tone="info" title={missing} />
        </div>
      )}
      {q.length < 2 ? (
        <p className="text-sm text-muted">
          Tapez au moins 2 caractères, ou ouvrez un module depuis la page{" "}
          <Link href="/aide" className="font-medium text-accent underline underline-offset-2">
            Aide
          </Link>
          .
        </p>
      ) : total === 0 && missing ? null : total === 0 ? (
        <EmptyState title={`Aucun résultat pour « ${q} »`}>
          {didYouMean}
          Vérifiez l&apos;orthographe ou essayez une partie du nom. Vous pouvez aussi ouvrir un module depuis la page{" "}
          <Link href="/aide" className="font-medium text-accent underline underline-offset-2">
            Aide
          </Link>
          .
        </EmptyState>
      ) : (
        <>
          {didYouMean}
          <p className="mb-3 text-meta text-muted" role="status" data-search-count>
            {more ? "Plus de " : ""}
            {pluriel(total, "résultat")} pour « {q} »{" "}
            {family && (
              <Link
                href={`/recherche?${new URLSearchParams({ q })}`}
                className="ml-2 inline-flex min-h-11 items-center font-semibold text-accent sm:min-h-6"
              >
                Chercher partout
              </Link>
            )}
          </p>
          <div className={family ? "max-w-3xl" : "grid gap-4 md:grid-cols-2 xl:grid-cols-3"} data-search-results>
            {groups.map((g) => (
              <Card key={g.key} data-search-group={g.key}>
                <CardTitle
                  hint={
                    g.more || (!searchFamily(g.key) && g.items.length >= SEARCH_LIMIT)
                      ? `${g.items.length} premiers résultats`
                      : undefined
                  }
                >
                  {g.label}
                </CardTitle>
                <ul className="divide-y divide-border">
                  {g.items.map((it) => (
                    <li key={it.id}>
                      <Link href={it.href} className="-mx-2 block rounded-btn px-2 py-2.5 hover:bg-surface-2">
                        <span className="line-clamp-2 text-sm font-medium">{it.title}</span>
                        {it.detail && <span className="line-clamp-2 text-meta text-muted">{it.detail}</span>}
                      </Link>
                    </li>
                  ))}
                </ul>
                {g.more &&
                  (family ? (
                    <p className="mt-2 text-meta text-muted">Ajoutez un mot à la recherche pour trouver les autres.</p>
                  ) : (
                    <Link
                      href={`/recherche?${new URLSearchParams({ q, famille: g.key })}`}
                      data-search-all={g.key}
                      className="mt-1 inline-flex min-h-11 items-center text-meta font-semibold text-accent sm:min-h-8"
                    >
                      Voir tous<span className="sr-only"> les résultats : {g.label}</span>
                    </Link>
                  ))}
              </Card>
            ))}
          </div>
        </>
      )}
    </>
  );
}
