import { headers } from "next/headers";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import type { Metadata } from "next";
import Link from "next/link";
import { FreshMarketing } from "@/components/social/fresh-marketing";
import { FilterChips } from "@/components/ui/filter-chips";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { isTheme, sentimentOf, sourceLabel, themeLabel } from "@/lib/reputation/rules";
import {
  REVIEW_FILTERS,
  listReviews,
  assigneesGone,
  reputationComparison,
  reputationMonthly,
} from "@/lib/services/marketing/reputation";
import { oldReviewsState } from "@/lib/services/marketing/avis-auto-anciens";
import { publicationsFor } from "@/lib/services/marketing/avis-auto-actions";
import { todayParis } from "@/lib/web/scope";
import { Pager } from "@/components/ui/pager";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { GoogleReadingAlert } from "@/components/google/reading-alert";
import { googleReadingProblems } from "@/lib/services/marketing/google-fiche";
import { loadScope } from "../scope-data";
import { splitTranslation } from "@/lib/google/moderation";
import { GoogleReplyBadge, frDay } from "./ui";
import { Stars } from "@/components/ui/stars";
import { ComparisonCard, MonthlyRatingCard } from "./analysis-cards";
import { FigureCard } from "@/components/finance/figure";
import { reviewFigures } from "@/lib/reputation/figures";
import { nombre } from "@/lib/format/nombre";

export const metadata: Metadata = { title: "Avis" };
/**
 * Avis affichés par page : les 5 derniers par défaut, réglable 5 / 10 / 20 / 50 / 100 (v0.569, demande du porteur :
 * « que les 5 derniers, trop long »).
 */
const PER_PAGE_CHOICES = [5, 10, 20, 50, 100] as const;
const DEFAULT_PER_PAGE = 5;
const LABEL: Record<string, string> = {
  a_repondre: "À répondre",
  a_relire: "À relire",
  negatifs: "Négatifs (1-2 ★)",
  tous: "Tous",
  transmis: "Transmis à moi",
};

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
  const perPage =
    PER_PAGE_CHOICES.find((n) => String(n) === (typeof sp.n === "string" ? sp.n : "")) ?? DEFAULT_PER_PAGE;
  const showAll = sp.p === "tout";
  // Plafond : un numéro de page géant (« ?p=99999999999999999999 ») dépassait la base (erreur 500, tour 8 Marketing).
  const askedPage = Math.min(1_000_000, Math.max(1, Number.parseInt(typeof sp.p === "string" ? sp.p : "1", 10) || 1));
  const [{ rows, total, stats, themes, themeTrend, isDemo }, monthly, cmp, problems] = await Promise.all([
    listReviews(
      s.ctx,
      { selection: scope.selection, filter, theme, page: askedPage, perPage, all: showAll, statistics: !inApp },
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
  const trend =
    stats.average90 && stats.averagePrevious90
      ? Number(stats.average90.replace(".", "")) - Number(stats.averagePrevious90.replace(".", ""))
      : null;
  const figs = reviewFigures(stats, today, isDemo);
  const link = (f: string, t?: string, p: number | "tout" = 1, n: number = perPage) =>
    `/reputation?${new URLSearchParams({ f, ...(sp.e ? { e: String(sp.e) } : {}), ...(t ? { t } : {}), ...(n !== DEFAULT_PER_PAGE ? { n: String(n) } : {}), ...(p === "tout" || p > 1 ? { p: String(p) } : {}) })}`;
  const max = Math.max(1, ...stats.distribution.map((d) => d.count));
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
      {!inApp && (
        <>
          <h2 className="sr-only">Chiffres clés</h2>
          <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4" data-review-figures>
            <FigureCard figure={figs.average} compact />
            <FigureCard
              figure={figs.average90}
              compact
              note={
                trend !== null && (
                  <span className={trend >= 0 ? "text-success" : "text-danger"}>
                    {`${trend >= 0 ? "+" : "−"}${(Math.abs(trend) / 10).toFixed(1).replace(".", ",")} par rapport aux 90 jours d'avant`}
                  </span>
                )
              }
            />
            <FigureCard figure={figs.responseRate} compact />
            <FigureCard figure={figs.lateNegative} compact />
          </div>

          <div className="mb-6 grid items-start gap-6 xl:grid-cols-[1fr_380px]">
            <MonthlyRatingCard monthly={monthly} />
            <Card data-distribution>
              <CardTitle>Répartition</CardTitle>
              <ul className="space-y-1.5">
                {[...stats.distribution].reverse().map((d) => (
                  <li key={d.stars} className="flex items-center gap-2 text-xs">
                    <span className="w-8">{d.stars} ★</span>
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3">
                      <span
                        className="block h-full rounded-full bg-warning"
                        style={{ width: `${(d.count / max) * 100}%` }}
                      />
                    </span>
                    <span className="num min-w-8 text-right">{nombre(d.count)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="min-w-0">
          {!inApp && old && old.ready && !old.demo && (old.unanswered > 0 || old.pending > 0) && (
            <Card className="mb-4" data-old-reviews>
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 grow basis-60">
                  <p className="text-sm font-semibold">
                    {old.unanswered > 0
                      ? `${old.unanswered} ancien${old.unanswered > 1 ? "s" : ""} avis Google sans réponse`
                      : "Anciens avis : réponses en cours d'envoi"}
                  </p>
                  <p className="text-xs text-muted">
                    {old.pending > 0
                      ? `${old.pending} réponse${old.pending > 1 ? "s" : ""} en cours d'envoi (40 par minute, de 8 h à 22 h)${old.published ? `, ${old.published} publiée${old.published > 1 ? "s" : ""}` : ""}. `
                      : old.published
                        ? `${old.published} déjà publiée${old.published > 1 ? "s" : ""}. `
                        : ""}
                    {old.unanswered > 0 && (
                      <>
                        Chaque avis reçoit votre réponse de sa note (
                        <Link href={`/reputation/reponses?c=${bulkEst!.id}`} className="text-accent underline">
                          Réponses aux avis
                        </Link>
                        ).
                      </>
                    )}
                  </p>
                </div>
                {old.unanswered > 0 && (
                  <Link
                    href={`/reputation/anciens-avis?c=${bulkEst!.id}`}
                    className="inline-flex h-11 items-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white lg:h-10"
                  >
                    Voir les réponses avant d&apos;envoyer
                  </Link>
                )}
              </div>
            </Card>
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
          {theme && (
            <p className="mb-3 flex flex-wrap items-center gap-2 text-sm" id="theme-choisi" data-theme-filter={theme}>
              Avis qui parlent de : <Badge tone="info">{themeLabel(theme)}</Badge>
              <span className="text-xs text-muted">12 derniers mois</span>
              <Link href={link(filter)} className="text-accent underline">
                Retirer ce thème
              </Link>
            </p>
          )}
          {rows.length === 0 ? (
            <EmptyState title={filter === "tous" ? "Aucun avis enregistré" : "Rien à traiter"}>
              Les avis Google arrivent ici automatiquement une fois votre fiche reliée (Réglages › Connexions), avec une
              réponse écrite pour chacun.
            </EmptyState>
          ) : (
            <Card className="p-0! sm:p-0!">
              <ul id="avis" className="scroll-mt-20 divide-y divide-border">
                {rows.map((r) => (
                  <li key={r.id} id={`avis-${r.id}`} className="scroll-mt-20">
                    <Link
                      href={`/reputation/${r.id}`}
                      className="block px-4 py-3 hover:bg-surface-2/50"
                      data-review={r.author ?? ""}
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <Stars n={r.rating} />
                        <span dir="auto" className="text-sm font-medium">
                          {r.author ?? "Anonyme"}
                        </span>
                        <span className="text-xs text-muted">
                          {sourceLabel(r.source)} · {frDay(r.reviewedOn)}
                          {scope.selection === "all" ? ` · ${r.establishmentName}` : ""}
                        </span>
                        {r.assignedTo &&
                          !r.repliedAt &&
                          (gone.has(r.id) ? (
                            <Badge tone="warning">À transmettre de nouveau</Badge>
                          ) : (
                            <Badge tone="info">Transmis</Badge>
                          ))}
                        <GoogleReplyBadge origin={r.replyOrigin} pub={pubs.get(r.id)} />
                        <span className="sm:ml-auto">
                          {r.repliedAt ? (
                            <Badge tone="success">Répondu</Badge>
                          ) : (
                            <Badge tone={sentimentOf(r.rating) === "negatif" ? "danger" : "warning"}>À répondre</Badge>
                          )}
                        </span>
                      </span>
                      {r.text && (
                        <span dir="auto" className="mt-1 line-clamp-2 text-sm text-fg">
                          {splitTranslation(r.text).original}
                        </span>
                      )}
                      {r.themes.length > 0 && (
                        <span className="mt-1 flex flex-wrap gap-1">
                          {r.themes.map((t) => (
                            <span
                              key={t}
                              className="rounded-full bg-surface-3 px-2 py-0.5 text-xs font-semibold text-muted"
                            >
                              {themeLabel(t)}
                            </span>
                          ))}
                        </span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {total > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="text-xs text-muted" data-reviews-range>
                {showAll
                  ? `${rows.length < total ? `${nombre(rows.length)} avis sur ${nombre(total)}` : `${nombre(total)} avis`}`
                  : `Avis ${nombre((page - 1) * perPage + 1)} à ${nombre((page - 1) * perPage + rows.length)} sur ${nombre(total)}`}
              </p>
              <nav
                aria-label="Avis affichés"
                className="ml-auto flex flex-wrap items-center gap-1 text-xs"
                data-per-page
              >
                <span className="mr-1 text-muted">Afficher</span>
                {PER_PAGE_CHOICES.map((n) => (
                  <Link
                    key={n}
                    href={link(filter, theme, 1, n)}
                    aria-current={!showAll && n === perPage ? "true" : undefined}
                    className={`inline-flex h-11 min-w-11 items-center justify-center rounded-full border px-2 font-semibold lg:h-7 lg:min-w-7 ${!showAll && n === perPage ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface hover:border-border-strong"}`}
                  >
                    {n}
                  </Link>
                ))}
              </nav>
            </div>
          )}
          <Pager
            page={page}
            pages={pages}
            href={(n) => `${link(filter, theme, n)}#avis`}
            label="Pages des avis"
            className="mt-4"
            all={
              pages > 1
                ? { href: link(filter, theme, "tout"), active: showAll, pagedHref: link(filter, theme) }
                : undefined
            }
          />
        </div>
        {!inApp && (
          <div className="min-w-0 space-y-6">
            <Card data-themes>
              <CardTitle hint="Repérés par mots-clés dans le texte des avis des 12 derniers mois : indicatif, à vérifier en lisant les avis.">
                Ce dont parlent vos clients
              </CardTitle>
              {themes.themes.length === 0 ? (
                <p className="text-sm text-muted">
                  {themes.analysed
                    ? "Aucun thème reconnu dans le texte des avis."
                    : "Donnée manquante : aucun avis avec texte sur 12 mois."}
                </p>
              ) : (
                <ul className="space-y-2">
                  {themes.themes.map((t) => (
                    <li key={t.code}>
                      <Link
                        href={`${link("tous", t.code)}#theme-choisi`}
                        className="-mx-2 flex min-h-11 items-center gap-2 rounded-lg px-2 py-1.5 lg:min-h-0 text-sm hover:bg-surface-2"
                        data-theme={t.code}
                        aria-current={theme === t.code ? "page" : undefined}
                      >
                        <span className="min-w-0 flex-1">
                          {t.label}
                          {(() => {
                            const tr = themeTrend.find((x) => x.code === t.code);
                            if (!tr || tr.trend === "stable") return null;
                            return (
                              <span
                                className={`block text-xs ${tr.trend === "hausse" ? "text-danger" : "text-success"}`}
                                data-theme-trend={tr.trend}
                              >
                                {tr.trend === "hausse" ? "↗ Plus de critiques" : "↘ Moins de critiques"} :{" "}
                                {nombre(tr.negative)} sur 90 jours, {nombre(tr.negativeBefore)} avant
                              </span>
                            );
                          })()}
                        </span>
                        <span className="num text-xs text-muted">{nombre(t.count)} avis</span>
                        {/* Positif au-dessus du négatif, alignés (demande du porteur, 18/12/2026). */}
                        <span className="flex w-24 shrink-0 flex-col items-end gap-1" data-theme-split>
                          {t.positive > 0 && (
                            <Badge tone="success">
                              {nombre(t.positive)} positif{t.positive > 1 ? "s" : ""}
                            </Badge>
                          )}
                          {t.negative > 0 && (
                            <Badge tone="danger">
                              {nombre(t.negative)} négatif{t.negative > 1 ? "s" : ""}
                            </Badge>
                          )}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {themes.analysed > 0 && (
                <p className="mt-2 text-xs text-muted">
                  {nombre(themes.analysed)} avis avec texte analysés. Les thèmes les plus critiqués sont en haut ; une
                  flèche signale un thème plus ou moins critiqué sur les 90 derniers jours que sur les 90 d&apos;avant.
                </p>
              )}
            </Card>
          </div>
        )}
      </div>
      {!inApp && cmp && <ComparisonCard cmp={cmp} />}
    </>
  );
}
