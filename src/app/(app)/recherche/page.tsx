import { ruleTitle } from "@/lib/help/regle-connue";
import { enToutesLettres } from "@/lib/help/sms";
import { versLeFrancais } from "@/lib/search/autre-langue";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { canSearch } from "@/lib/shell/navigation";
import { requirePage } from "@/lib/auth/session";
import { SEARCH_LIMIT, globalSearch, searchFamily, type SearchGroup } from "@/lib/services/core/search";
import { suggestionFor } from "@/lib/services/core/search-suggest";
import { logged } from "@/lib/fallback";
import { pluriel } from "@/lib/format/pluriel";
import { todayParis } from "@/lib/web/scope";
import { db } from "@/lib/db/pool";
import { viewOf } from "@/lib/modules/packs";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { openSearchGroups } from "@/lib/search/visible";
import { MODULE_PAGES, searchPages } from "@/lib/search/pages";
import { avecOutilsPdf } from "@/lib/search/outils-pdf";
import { SPLIT_NOTICE, isQuestion } from "@/lib/search/phrase";
import { peutDemander } from "@/lib/ialtair/droits";
import { helpGroup, missingAnswer } from "@/lib/help";
import { motFrancais } from "@/lib/search/autres-langues";
import { emergencyFor } from "@/lib/search/secours";
import { CallNumbers, EmergencyNotice } from "@/components/emergency-notice";
import { guidesOf } from "@/lib/help/access";
import { searchSettings, withSettings } from "@/lib/shell/settings-index";
import { menuCategories, settingEntries } from "../menu-categories";
import { droitManquant } from "@/lib/auth/droits-des-pages";
import { dansLeDelai } from "@/lib/delai";
import { hasPermission } from "@/lib/auth/permissions";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Recherche" };

/** Pages et réglages : les premiers visibles, les autres repliés dans la même carte. */
const PAGES_LIMIT = 30;

const ItemList = ({ items }: { items: SearchGroup["items"] }) => (
  <ul className="divide-y divide-border">
    {items.map((it) => (
      <li key={it.id}>
        <Link href={it.href} className="-mx-2 block rounded-btn px-2 py-2.5 hover:bg-surface-2">
          <span className="line-clamp-2 text-sm font-medium">{it.title}</span>
          {it.detail && <span className="line-clamp-2 text-meta text-muted">{it.detail}</span>}
        </Link>
      </li>
    ))}
  </ul>
);

/** Rien ici : chercher dans les autres rubriques. */
function ChercherPartout({
  didYouMean,
  more,
  total,
  q,
  family,
  groups,
}: {
  didYouMean: "" | ReactNode | null;
  more: boolean;
  total: number;
  q: string;
  family: Awaited<ReturnType<typeof searchFamily>>;
  groups: Awaited<ReturnType<typeof openSearchGroups>>;
}) {
  return (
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
      {groups.some((g) => g.split) && (
        <p className="mb-3 text-sm text-fg" data-search-split>
          {SPLIT_NOTICE}
        </p>
      )}
      <div
        className={family ? "max-w-3xl" : "grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3"}
        data-search-results
      >
        {groups.map((g) => (
          <Card key={g.key} data-search-group={g.key}>
            <CardTitle hint={g.more ? `${g.items.length} premiers résultats` : undefined}>{g.label}</CardTitle>
            <ItemList items={family ? g.items : g.items.slice(0, SEARCH_LIMIT)} />
            {!family && g.items.length > SEARCH_LIMIT && (
              <details data-search-rest={g.key}>
                <summary className="flex min-h-11 cursor-pointer items-center text-meta font-semibold text-accent sm:min-h-8">
                  Voir {pluriel(g.items.length - SEARCH_LIMIT, "autre")}
                </summary>
                <ItemList items={g.items.slice(SEARCH_LIMIT)} />
              </details>
            )}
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
  );
}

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
  // Ensemble : une base lente ne fait pas attendre deux fois.
  const [found, menu, guides] = await Promise.all([
    globalSearch(s.ctx, raw, todayParis(), db, family),
    menuCategories(s),
    family ? [] : guidesOf(s),
  ]);
  const q = found.q;
  // « Payslip » : les pages se cherchent avec le mot français, les fiches avec le mot tapé.
  const french = family ? null : versLeFrancais(q);
  const words = french ?? q;
  // Audit 100/100 C-12 : les pages du menu de ce compte d'abord (même calcul que le menu : aucune page refusée).
  const central = isCentralPurchasing(s.user);
  const pages = family
    ? null
    : avecOutilsPdf(
        searchPages(
          menu,
          words,
          (permission) => hasPermission(s.ctx, permission as Parameters<typeof hasPermission>[1]),
          PAGES_LIMIT,
        ),
        words,
        menu,
      );
  const help = family ? null : helpGroup(words, guides);
  const groups = openSearchGroups(
    family
      ? found.groups
      : [
          ...withSettings(pages, searchSettings(settingEntries(s), words, PAGES_LIMIT), found.groups, words),
          ...(help ? [help] : []),
        ],
    viewOf(s.org),
    central,
  );
  const total = groups.reduce((a, g) => a + g.items.length, 0);
  const more = groups.some((g) => g.more);
  const suggestion =
    found.incomplete || french
      ? null
      : await dansLeDelai(
          suggestionFor(
            s.ctx,
            q,
            todayParis(),
            groups.filter((g) => g.key !== help?.key),
          ),
        ).catch(logged("recherche-proposition", null));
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
  const missing = family ? null : french ? motFrancais(french) : missingAnswer(q);
  const emergency = family ? null : (emergencyFor(q) ?? emergencyFor(enToutesLettres(words)));
  const rule = family || missing || emergency ? null : ruleTitle(french ?? enToutesLettres(q));
  const ruleLink = rule && (
    <p className="mb-3">
      <Link
        href={`/aide?${new URLSearchParams({ q })}`}
        className="inline-flex min-h-11 items-center text-sm font-semibold text-accent underline underline-offset-2 sm:min-h-8"
        data-search-rule
      >
        Lire la réponse : {rule}
      </Link>
    </p>
  );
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
  // Rien à montrer : les rubriques du menu, avec quelques pages, plutôt qu'un écran vide.
  const shortcuts = (
    <nav aria-label="Ouvrir une rubrique" data-search-shortcuts>
      <h2 className="mb-2.5 text-lead font-semibold text-fg">Ou ouvrez une rubrique</h2>
      <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
        {menu.map((c) => (
          <li key={c.code}>
            <Link
              href={c.href}
              className="flex min-h-14 flex-col justify-center rounded-xl border border-border bg-surface px-3.5 py-2.5 hover:bg-surface-2"
            >
              <span className="text-sm font-semibold text-fg">{c.label}</span>
              <span className="line-clamp-1 text-meta text-muted">
                {[
                  ...c.entries.flatMap((e) => [e, ...(e.children ?? [])]),
                  // Le HACCP s'ouvre sur ses tuiles : ses pages ne sont pas dans la colonne du menu.
                  ...(MODULE_PAGES[c.href] ?? []).filter(
                    (p) =>
                      hasPermission(s.ctx, p.permission as Parameters<typeof hasPermission>[1]) &&
                      !droitManquant(s.ctx, p.href),
                  ),
                ]
                  .map((x) => x.label)
                  .filter((l) => l !== c.label)
                  .slice(0, 3)
                  .join(", ")}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR"
        title="Recherche"
        description="Une page, un réglage, un nom, un produit, une facture ou un lot."
      />
      {emergency && (
        <div className="mb-4 max-w-3xl">
          <EmergencyNotice e={emergency} />
        </div>
      )}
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
          // Sinon la page défile jusqu'au champ et cache la consigne sur un petit écran.
          autoFocus={!emergency}
          placeholder="Ex. saumon, Lefèvre"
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
      {ruleLink}
      {ask}
      {missing && (
        <div className="mb-4" data-search-missing>
          <Alert tone="info" title={missing} />
          {!emergency && <CallNumbers text={missing} />}
        </div>
      )}
      {q.length < 2 ? (
        <>
          {q && <p className="mb-4 text-sm text-muted">Tapez au moins 2 caractères.</p>}
          {shortcuts}
        </>
      ) : total === 0 && (missing || emergency || rule) ? null : total === 0 ? (
        <>
          <EmptyState title={`Aucun résultat pour « ${q} »`}>
            {didYouMean}
            Vérifiez l&apos;orthographe ou essayez une partie du nom.
          </EmptyState>
          <div className="mt-6">{shortcuts}</div>
        </>
      ) : (
        <ChercherPartout didYouMean={didYouMean} more={more} total={total} q={q} family={family} groups={groups} />
      )}
    </>
  );
}
