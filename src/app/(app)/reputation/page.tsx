import type { Metadata } from "next";
import Link from "next/link";
import { FilterChips } from "@/components/ui/filter-chips";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { isTheme, sentimentOf, sourceLabel, themeLabel } from "@/lib/reputation/rules";
import {
  REVIEW_FILTERS,
  listReviews,
  reputationComparison,
  reputationMonthly,
} from "@/lib/services/marketing/reputation";
import { oldReviewsState, publicationsFor } from "@/lib/services/marketing/review-autopublish";
import { replyToOldReviewsAction } from "./google-actions";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Pager } from "@/components/ui/pager";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { GoogleReplyBadge, Stars, fr1, frDay } from "./ui";
import { ComparisonCard, MonthlyRatingCard } from "./analysis-cards";

export const metadata: Metadata = { title: "Avis" };
/**
 * Avis affichés par page : les 5 derniers par défaut, réglable 5 / 10 / 20 / 50 / 100 (v0.568, demande du porteur :
 * « que les 5 derniers, trop long »).
 */
const PER_PAGE_CHOICES = [5, 10, 20, 50, 100] as const;
const DEFAULT_PER_PAGE = 5;
const LABEL: Record<string, string> = {
  a_repondre: "À répondre",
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
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const today = todayParis();
  const filter = REVIEW_FILTERS.find((f) => f === sp.f) ?? "tous";
  const manage = hasPermission(s.ctx, "reviews.manage");
  const theme = typeof sp.t === "string" && isTheme(sp.t) ? sp.t : undefined;
  const perPage =
    PER_PAGE_CHOICES.find((n) => String(n) === (typeof sp.n === "string" ? sp.n : "")) ?? DEFAULT_PER_PAGE;
  const [{ rows: all, stats, themes }, monthly, cmp] = await Promise.all([
    listReviews(s.ctx, { selection: scope.selection, filter, theme }, today),
    reputationMonthly(s.ctx, { selection: scope.selection }, today),
    scope.selection === "all" && scope.establishments.length > 1
      ? reputationComparison(s.ctx, { selection: scope.selection, preset: "12m" }, today)
      : Promise.resolve(null),
  ]);
  const pages = Math.max(1, Math.ceil(all.length / perPage));
  const page = Math.min(pages, Math.max(1, Number.parseInt(typeof sp.p === "string" ? sp.p : "1", 10) || 1));
  const showAll = sp.p === "tout";
  const rows = showAll ? all : all.slice((page - 1) * perPage, page * perPage);
  const pubs = await publicationsFor(
    s.ctx,
    rows.map((r) => r.id),
  );
  // « Répondre à tous les anciens avis » (v0.329) : pour un établissement précis (ou le seul accessible).
  const bulkEst =
    scope.establishments.find((e) => e.id === scope.selection) ??
    (scope.establishments.length === 1 ? scope.establishments[0] : undefined);
  const old = manage && bulkEst ? await oldReviewsState(s.ctx, bulkEst.id) : null;
  const trend =
    stats.average90 && stats.averagePrevious90
      ? Number(stats.average90.replace(".", "")) - Number(stats.averagePrevious90.replace(".", ""))
      : null;
  const link = (f: string, t?: string, p: number | "tout" = 1, n: number = perPage) =>
    `/reputation?${new URLSearchParams({ f, ...(sp.e ? { e: String(sp.e) } : {}), ...(t ? { t } : {}), ...(n !== DEFAULT_PER_PAGE ? { n: String(n) } : {}), ...(p === "tout" || p > 1 ? { p: String(p) } : {}) })}`;
  const max = Math.max(1, ...stats.distribution.map((d) => d.count));
  return (
    <>
      <PageHeader eyebrow="Marketing · Google" title="Avis" />
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card>
          <p className="text-xs font-medium text-muted">Note moyenne</p>
          <p
            className="num mt-2 text-h3 font-bold leading-tight tracking-[-0.03em] text-fg"
            data-figure="reviews.average"
          >
            {stats.average ? `${fr1(stats.average)} / 5` : "Donnée manquante"}
          </p>
          <p className="mt-1.5 text-xs text-muted">{stats.count} avis enregistré(s)</p>
        </Card>
        <Card>
          <p className="text-xs font-medium text-muted">90 derniers jours</p>
          <p className="num mt-2 text-h3 font-bold leading-tight tracking-[-0.03em] text-fg">
            {stats.average90 ? `${fr1(stats.average90)} / 5` : "Donnée manquante"}
          </p>
          <p
            className={`mt-1.5 text-xs ${trend === null ? "text-muted" : trend >= 0 ? "text-success" : "text-danger"}`}
          >
            {trend === null
              ? `${stats.count90} avis`
              : `${trend >= 0 ? "+" : "−"}${(Math.abs(trend) / 10).toFixed(1).replace(".", ",")} par rapport aux 90 jours d'avant`}
          </p>
        </Card>
        <Card>
          <p className="text-xs font-medium text-muted">Taux de réponse</p>
          <p className="num mt-2 text-h3 font-bold leading-tight tracking-[-0.03em] text-fg">
            {stats.responseRatePct === null ? "Donnée manquante" : `${stats.responseRatePct} %`}
          </p>
          <p className="mt-1.5 text-xs text-muted">{stats.unanswered} avis sans réponse</p>
        </Card>
        <Card>
          <p className="text-xs font-medium text-muted">Avis négatifs en attente</p>
          <p
            className={`num mt-2 text-h3 font-bold leading-tight tracking-[-0.03em] ${stats.lateNegative ? "text-danger" : "text-fg"}`}
          >
            {stats.lateNegative}
          </p>
          <p className="mt-1.5 text-xs text-muted">1-2 ★ sans réponse depuis plus de 2 jours</p>
        </Card>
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
                <span className="num w-8 text-right">{d.count}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="min-w-0">
          {old && old.ready && !old.demo && (old.unanswered > 0 || old.pending > 0) && (
            <Card className="mb-4" data-old-reviews>
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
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
                        <Link
                          href={`/administration/modules/reponses-avis?c=${bulkEst!.id}`}
                          className="text-accent underline"
                        >
                          Réponses aux avis
                        </Link>
                        ).
                      </>
                    )}
                  </p>
                </div>
                {old.unanswered > 0 && (
                  <ActionForm
                    action={replyToOldReviewsAction}
                    hidden={{ establishmentId: bulkEst!.id }}
                    submit="Répondre à tous les anciens avis"
                    pending="Envoi en cours…"
                    confirm={`Publier sur Google une réponse à ${old.unanswered} ancien${old.unanswered > 1 ? "s" : ""} avis, avec vos réponses par note ?`}
                    className="space-y-2"
                    buttonClass="inline-flex h-11 items-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white disabled:opacity-50 lg:h-10"
                  />
                )}
              </div>
            </Card>
          )}
          <FilterChips
            label="Filtrer les avis"
            active={filter}
            items={REVIEW_FILTERS.filter((f) => f !== "transmis" || manage).map((f) => ({
              key: f,
              label: LABEL[f]!,
              href: link(f, theme),
            }))}
          />
          {theme && (
            <p className="mb-3 flex flex-wrap items-center gap-2 text-sm" data-theme-filter={theme}>
              Avis qui parlent de : <Badge tone="info">{themeLabel(theme)}</Badge>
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
            <Card className="p-0">
              <ul className="divide-y divide-border">
                {rows.map((r) => (
                  <li key={r.id}>
                    <Link
                      href={`/reputation/${r.id}`}
                      className="block px-4 py-3 hover:bg-surface-2/50"
                      data-review={r.author ?? ""}
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <Stars n={r.rating} />
                        <span className="text-sm font-medium">{r.author ?? "Anonyme"}</span>
                        <span className="text-xs text-muted">
                          {sourceLabel(r.source)} · {frDay(r.reviewedOn)}
                          {scope.selection === "all" ? ` · ${r.establishmentName}` : ""}
                        </span>
                        {r.assignedTo && !r.repliedAt && <Badge tone="info">Transmis</Badge>}
                        <GoogleReplyBadge origin={r.replyOrigin} pub={pubs.get(r.id)} />
                        <span className="ml-auto">
                          {r.repliedAt ? (
                            <Badge tone="success">Répondu</Badge>
                          ) : (
                            <Badge tone={sentimentOf(r.rating) === "negatif" ? "danger" : "warning"}>À répondre</Badge>
                          )}
                        </span>
                      </span>
                      {r.text && <span className="mt-1 line-clamp-2 block text-sm text-fg/85">{r.text}</span>}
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
          {all.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="text-xs text-muted" data-reviews-range>
                {showAll
                  ? `${all.length} avis`
                  : `Avis ${(page - 1) * perPage + 1} à ${(page - 1) * perPage + rows.length} sur ${all.length}`}
              </p>
              <nav aria-label="Avis affichés" className="ml-auto flex items-center gap-1 text-xs" data-per-page>
                <span className="mr-1 text-muted">Afficher</span>
                {PER_PAGE_CHOICES.map((n) => (
                  <Link
                    key={n}
                    href={link(filter, theme, 1, n)}
                    aria-current={!showAll && n === perPage ? "true" : undefined}
                    className={`inline-flex h-9 min-w-9 items-center justify-center rounded-full border px-2 font-semibold lg:h-7 lg:min-w-7 ${!showAll && n === perPage ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface hover:border-border-strong"}`}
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
            href={(n) => link(filter, theme, n)}
            label="Pages des avis"
            className="mt-4"
            all={
              pages > 1
                ? { href: link(filter, theme, "tout"), active: showAll, pagedHref: link(filter, theme) }
                : undefined
            }
          />
        </div>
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
                      href={link("tous", t.code)}
                      className="-mx-2 flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2"
                      data-theme={t.code}
                      aria-current={theme === t.code ? "page" : undefined}
                    >
                      <span className="min-w-0 flex-1">{t.label}</span>
                      <span className="num text-xs text-muted">{t.count} avis</span>
                      {/* Positif au-dessus du négatif, alignés (demande du porteur, 18/12/2026). */}
                      <span className="flex w-24 shrink-0 flex-col items-end gap-1" data-theme-split>
                        {t.positive > 0 && (
                          <Badge tone="success">
                            {t.positive} positif{t.positive > 1 ? "s" : ""}
                          </Badge>
                        )}
                        {t.negative > 0 && (
                          <Badge tone="danger">
                            {t.negative} négatif{t.negative > 1 ? "s" : ""}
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
                {themes.analysed} avis avec texte analysés. Les thèmes les plus critiqués sont en haut.
              </p>
            )}
          </Card>
        </div>
      </div>
      {cmp && <ComparisonCard cmp={cmp} />}
    </>
  );
}
