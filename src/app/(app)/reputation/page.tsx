import { headers } from "next/headers";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import type { Metadata } from "next";
import Link from "next/link";
import { FreshMarketing } from "@/components/social/fresh-marketing";
import { FilterChips } from "@/components/ui/filter-chips";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { isTheme, themeLabel } from "@/lib/reputation/rules";
import { REVIEW_FILTERS, listReviews } from "@/lib/services/marketing/reputation-lecture";
import { assigneesGone } from "@/lib/services/marketing/reputation-attribution";
import { reputationComparison, reputationMonthly } from "@/lib/services/marketing/reputation-comparaison";
import { oldReviewsState } from "@/lib/services/marketing/avis-auto-anciens";
import { bulkQueued } from "@/lib/services/marketing/avis-auto-arret";
import { publicationsFor } from "@/lib/services/marketing/avis-auto-actions";
import { todayParis } from "@/lib/web/scope";
import { Pager } from "@/components/ui/pager";
import { Badge, EmptyState, Input, PageHeader } from "@/components/ui/primitives";
import { GoogleReadingAlert } from "@/components/google/reading-alert";
import { googleReadingProblems } from "@/lib/services/marketing/google-fiche";
import { loadScope } from "../scope-data";
import { ComparisonCard } from "./analysis-cards";
import { reviewFigures } from "@/lib/reputation/figures";
import { AnciensAvis } from "./avis-anciens";
import { ChiffresAvis } from "./avis-chiffres";
import { DEFAULT_PER_PAGE, LABEL, PER_PAGE_CHOICES, type Lien } from "./avis-commun";
import { ListeAvis, PiedAvis } from "./avis-liste";
import { ThemesAvis } from "./avis-themes";

export const metadata: Metadata = { title: "Avis" };

/** Recherche, filtres et liste des avis. */
function AvisColumn({
  inApp,
  bulkEst,
  old,
  queued,
  filter,
  manage,
  link,
  theme,
  total,
  q,
  sp,
  perPage,
  rows,
  sansRecherche,
  gone,
  pubs,
  scope,
  page,
  showAll,
  pages,
}: {
  inApp: boolean;
  bulkEst:
    { id: string; name: string; companyName: string; city: string | null; postalCode: string | null } | undefined;
  old: Awaited<ReturnType<typeof oldReviewsState>> | null;
  /** Réponses d'un envoi groupé encore en file. */
  queued: number;
  filter: "tous" | "a_repondre" | "a_relire" | "negatifs" | "transmis";
  manage: boolean;
  link: Lien;
  theme: "cuisine" | "reservation" | "quantite" | "prix" | "service" | "attente" | "ambiance" | "proprete" | undefined;
  total: number;
  q: string;
  sp: Record<string, string | string[] | undefined>;
  perPage: 5 | 10 | 20 | 50 | 100;
  rows: Awaited<ReturnType<typeof listReviews>>["rows"];
  sansRecherche: string;
  gone: Awaited<ReturnType<typeof assigneesGone>>;
  pubs: Awaited<ReturnType<typeof publicationsFor>>;
  scope: Awaited<ReturnType<typeof loadScope>>;
  page: number;
  showAll: boolean;
  pages: number;
}) {
  return (
    <div className="min-w-0">
      {!inApp && bulkEst && old && old.ready && !old.demo && (old.unanswered > 0 || old.pending > 0) && (
        <AnciensAvis old={old} estId={bulkEst.id} queued={queued} />
      )}
      <FilterChips
        label="Filtrer les avis"
        active={filter}
        items={REVIEW_FILTERS.filter(
          // « À relire » : ouvert depuis Aujourd'hui, pas un choix de plus dans la barre le reste du temps.
          (f) => (f !== "transmis" || manage) && (f !== "a_relire" || filter === f),
        ).map((f) => ({
          key: f,
          label: LABEL[f]!,
          href: link(f, theme),
        }))}
      />
      {(total > 0 || q) && (
        <form
          method="get"
          action="/reputation"
          role="search"
          className="mb-4 flex items-center gap-2"
          data-reviews-search
        >
          <input type="hidden" name="f" value={filter} />
          {typeof sp.e === "string" && <input type="hidden" name="e" value={sp.e} />}
          {theme && <input type="hidden" name="t" value={theme} />}
          {perPage !== DEFAULT_PER_PAGE && <input type="hidden" name="n" value={perPage} />}
          <label htmlFor="avis-q" className="sr-only">
            Chercher un avis
          </label>
          <Input
            // Recherche effacée par un lien : la case suit l'adresse.
            key={q}
            id="avis-q"
            name="q"
            type="search"
            enterKeyHint="search"
            maxLength={80}
            defaultValue={q}
            placeholder="Nom du client ou mot de l'avis"
            className="w-full sm:max-w-sm"
          />
        </form>
      )}
      {theme && (
        <p className="mb-3 flex flex-wrap items-center gap-2 text-sm" id="theme-choisi" data-theme-filter={theme}>
          Avis qui parlent de : <Badge tone="info">{themeLabel(theme)}</Badge>
          <span className="text-xs text-muted">12 derniers mois</span>
          <Link href={link(filter)} className="text-accent underline">
            Retirer ce thème
          </Link>
        </p>
      )}
      {rows.length === 0 && q ? (
        <EmptyState title="Aucun avis ne correspond">
          Rien pour « {q} »{filter !== "tous" || theme ? " parmi les avis affichés" : ""}.{" "}
          <Link
            href={filter !== "tous" || theme ? link("tous") : sansRecherche}
            className="text-accent underline"
            data-search-wider
          >
            {filter !== "tous" || theme ? "Chercher dans tous les avis" : "Revenir à tous les avis"}
          </Link>
        </EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState title={filter === "tous" ? "Aucun avis enregistré" : "Rien à traiter"}>
          {filter === "tous"
            ? "Les avis Google arrivent ici automatiquement une fois votre fiche reliée (Réglages › Connexions), avec une réponse écrite pour chacun."
            : "Aucun avis dans ce tri pour l'instant : les prochains s'afficheront ici dès leur arrivée."}
        </EmptyState>
      ) : (
        <ListeAvis rows={rows} gone={gone} pubs={pubs} tous={scope.selection === "all"} />
      )}
      {total > 0 && (
        <PiedAvis
          montres={rows.length}
          total={total}
          page={page}
          perPage={perPage}
          showAll={showAll}
          filter={filter}
          theme={theme}
          link={link}
        />
      )}
      <Pager
        page={page}
        pages={pages}
        href={(n) => `${link(filter, theme, n)}#avis`}
        label="Pages des avis"
        className="mt-4"
        all={
          pages > 1 ? { href: link(filter, theme, "tout"), active: showAll, pagedHref: link(filter, theme) } : undefined
        }
      />
    </div>
  );
}

export default async function ReputationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.view");
  const sp = await searchParams;
  // Application MARKETING (v0.684.0, Jonas 20/12) : la liste des avis pour répondre ; chiffres et analyses sur ordinateur.
  const inApp = !!storeAppFromUserAgent((await headers()).get("user-agent"));
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const today = todayParis();
  const filter = REVIEW_FILTERS.find((f) => f === sp.f) ?? "tous";
  const manage = hasPermission(s.ctx, "reviews.manage");
  const theme = typeof sp.t === "string" && isTheme(sp.t) ? sp.t : undefined;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const perPage =
    PER_PAGE_CHOICES.find((n) => String(n) === (typeof sp.n === "string" ? sp.n : "")) ?? DEFAULT_PER_PAGE;
  const showAll = sp.p === "tout";
  // Plafond : un numéro de page géant (« ?p=99999999999999999999 ») dépassait la base (erreur 500, tour 8 Marketing).
  const askedPage = Math.min(1_000_000, Math.max(1, Number.parseInt(typeof sp.p === "string" ? sp.p : "1", 10) || 1));
  const [{ rows, total, stats, themes, themeTrend, isDemo }, monthly, cmp, problems] = await Promise.all([
    listReviews(
      s.ctx,
      { selection: scope.selection, filter, theme, q, page: askedPage, perPage, all: showAll, statistics: !inApp },
      today,
    ),
    inApp ? [] : reputationMonthly(s.ctx, { selection: scope.selection }, today),
    !inApp && scope.selection === "all" && scope.establishments.length > 1
      ? reputationComparison(s.ctx, { selection: scope.selection, preset: "12m" }, today)
      : Promise.resolve(null),
    googleReadingProblems(s.ctx, scope.selection === "all" ? scope.establishments.map((e) => e.id) : [scope.selection]),
  ]);
  const pages = Math.max(1, Math.ceil(total / perPage));
  const page = Math.min(pages, askedPage);
  const pubs = await publicationsFor(
    s.ctx,
    rows.map((r) => r.id),
  );
  const gone = await assigneesGone(s.ctx, rows);
  // « Répondre à tous les anciens avis » (v0.329) : pour un établissement précis (ou le seul accessible).
  const bulkEst =
    scope.establishments.find((e) => e.id === scope.selection) ??
    (scope.establishments.length === 1 ? scope.establishments[0] : undefined);
  const old = manage && bulkEst ? await oldReviewsState(s.ctx, bulkEst.id) : null;
  const queued = old?.pending && bulkEst ? await bulkQueued(s.ctx, bulkEst.id, "anciens") : 0;
  const figs = reviewFigures(stats, today, isDemo);
  const link: Lien = (f, t, p = 1, n = perPage) =>
    `/reputation?${new URLSearchParams({ f, ...(sp.e ? { e: String(sp.e) } : {}), ...(t ? { t } : {}), ...(q ? { q } : {}), ...(n !== DEFAULT_PER_PAGE ? { n: String(n) } : {}), ...(p === "tout" || p > 1 ? { p: String(p) } : {}) })}`;
  const sansRecherche = `/reputation?${new URLSearchParams({ f: "tous", ...(sp.e ? { e: String(sp.e) } : {}) })}`;
  return (
    <>
      <FreshMarketing />
      <PageHeader
        eyebrow="Marketing · Google"
        title="Avis"
        actions={
          inApp ? undefined : (
            <Link
              href={`/reputation/reponses${scope.selection === "all" ? "" : `?e=${scope.selection}`}`}
              className="inline-flex h-11 items-center lg:h-10 rounded-btn border border-border bg-surface px-3 text-sm font-semibold hover:border-border-strong hover:bg-surface-2"
              data-reply-rules-link
            >
              Réponses automatiques
            </Link>
          )
        }
      />
      <GoogleReadingAlert problems={problems} />
      {!inApp && <ChiffresAvis stats={stats} figs={figs} monthly={monthly} />}

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <AvisColumn
          inApp={inApp}
          bulkEst={bulkEst}
          old={old}
          queued={queued}
          filter={filter}
          manage={manage}
          link={link}
          theme={theme}
          total={total}
          q={q}
          sp={sp}
          perPage={perPage}
          rows={rows}
          sansRecherche={sansRecherche}
          gone={gone}
          pubs={pubs}
          scope={scope}
          page={page}
          showAll={showAll}
          pages={pages}
        />
        {!inApp && <ThemesAvis themes={themes} themeTrend={themeTrend} theme={theme} link={link} />}
      </div>
      {!inApp && cmp && <ComparisonCard cmp={cmp} />}
    </>
  );
}
