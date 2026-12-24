import { pourquoiManque } from "@/lib/help/manques";
import { Check } from "lucide-react";
import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { getGoogleFiche, googleReadingProblems, type FicheKpi } from "@/lib/services/marketing/google-fiche";
import { todayParis } from "@/lib/web/scope";
import { formatFigure } from "@/components/finance/figure";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { GoogleReadingAlert } from "@/components/google/reading-alert";
import { loadScope } from "../../scope-data";
import { nombre } from "@/lib/format/nombre";
import { RestaurantLink } from "@/components/ui/restaurant-link";

export const metadata: Metadata = { title: "Ma fiche Google" };
export const dynamic = "force-dynamic";

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const MONTH_LONG = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const mLabel = (m: string) => MONTHS[Number(m.slice(5, 7)) - 1] ?? m;
const mLong = (m: string) => `${MONTH_LONG[Number(m.slice(5, 7)) - 1] ?? m} ${m.slice(0, 4)}`;
const dec = (n: number) => n.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmtAt = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const frDate = (iso: string) => iso.split("-").reverse().join("/");
const tab = (on: boolean) =>
  `inline-flex h-10 shrink-0 items-center rounded-full border px-3 text-xs font-semibold lg:h-8 ${on ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`;

function Trend({ pct }: { pct: number | null }) {
  if (pct === null) return null;
  const tone = pct > 0 ? "text-success" : pct < 0 ? "text-danger" : "text-muted";
  return (
    <span className={`ml-1.5 text-xs font-semibold ${tone}`} title="Par rapport aux 28 jours précédents">
      {pct > 0 ? "+" : ""}
      {pct} %
    </span>
  );
}

/** Tuile KPI : valeur de la Figure ou « Donnée manquante » avec son motif. */
function Kpi({ k }: { k: FicheKpi }) {
  const f = k.figure;
  return (
    <div
      className="rounded-xl border border-border bg-surface p-4"
      data-figure={f.key}
      title={`${f.formula} · Source : ${f.sources.join(", ")}`}
    >
      <p className="text-xs text-muted">{f.label}</p>
      {f.value === null ? (
        <p data-manque={pourquoiManque(f)} className="mt-1 text-sm font-semibold text-muted">
          Donnée manquante
        </p>
      ) : (
        <p className="num mt-1 text-2xl font-bold tracking-tight">
          {formatFigure(f)}
          <Trend pct={k.trend} />
        </p>
      )}
    </div>
  );
}

export default async function GoogleFichePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  if (!scope.establishments.length) return <EmptyState title="Aucun établissement accessible" />;
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0]!;
  const today = todayParis();
  const [f, problems] = await Promise.all([
    getGoogleFiche(s.ctx, est.id, today),
    googleReadingProblems(s.ctx, [est.id]),
  ]);
  // Fiche non reliée : seules la note et les avis (déjà dans ALTAIR) s'affichent, pas une rangée de « Donnée manquante » (MKA-02).
  const linked = !!f.location;
  const rating = f.rating;
  const c = f.counter;
  const maxMonth = Math.max(1, ...f.months.map((m) => m.maps + m.search));
  const maxKw = Math.max(1, ...f.keywords.map((k) => k.count ?? k.below ?? 0));
  const maxStar = Math.max(1, ...f.stars.map((x) => x.count));
  const m = f.month;
  // Une saisie commencée pour un restaurant ne suit jamais vers un autre.
  return (
    <Fragment key={est.id}>
      <PageHeader
        eyebrow={`Marketing · Google · ${est.name}`}
        title="Ma fiche Google"
        description="Ce que votre fiche Google donne : vues, appels, itinéraires, recherches, avis du mois et nombre d'avis 5 ★ pour passer à la note suivante."
      />
      {scope.establishments.length > 1 && (
        <nav aria-label="Établissement" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0">
          {scope.establishments.map((e) => (
            <RestaurantLink
              key={e.id}
              href={`/reputation/fiche?e=${e.id}`}
              aria-current={e.id === est.id ? "page" : undefined}
              className={tab(e.id === est.id)}
            >
              {e.name}
            </RestaurantLink>
          ))}
        </nav>
      )}
      <GoogleReadingAlert problems={problems} />
      {!f.insights && !problems.length && (
        <div className="mb-4" data-fiche-waiting>
          <Alert tone={f.insightsError ? "warning" : "info"} title={f.missingReason}>
            {!f.location ? (
              <Link href="/administration/connexions" className="underline">
                Relier ma fiche Google
              </Link>
            ) : (
              "Les vues, appels, itinéraires et recherches s'afficheront ici dès la première lecture chez Google. Les avis ci-dessous sont déjà à jour."
            )}
          </Alert>
        </div>
      )}
      {f.staleReason && !problems.length && (
        <div className="mb-4" data-fiche-stale>
          <Alert tone="warning" title="Les chiffres de la fiche ne sont plus relevés">
            {f.staleReason} Ceux ci-dessous datent du {fmtAt(f.insights!.fetchedAt)}. ALTAIR réessaie tout seul.
          </Alert>
        </div>
      )}
      {f.insights && (
        <p className="mb-3 text-xs text-muted">
          Chiffres Google sur 28 jours, jusqu&apos;au {frDate(f.perfEnd!)} (relevés le {fmtAt(f.insights.fetchedAt)}).
          Évolution comparée aux 28 jours d&apos;avant.
        </p>
      )}

      <section
        aria-label="Chiffres de la fiche"
        className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3 md:grid-cols-3 xl:grid-cols-7"
      >
        <div className="rounded-xl border border-accent/40 bg-surface p-4" data-fiche-rating>
          <p className="text-xs text-muted">Note Google</p>
          {rating ? (
            <p className="num mt-1 text-2xl font-bold tracking-tight">
              {dec(c?.shown ?? Math.round(rating.average * 10) / 10)}
              <span className="ml-1 text-sm font-medium text-muted">/ 5 · {nombre(rating.total)} avis</span>
            </p>
          ) : (
            <p className="mt-1 text-sm font-semibold text-muted">Donnée manquante</p>
          )}
        </div>
        {linked && f.kpis.map((k) => <Kpi key={k.figure.key} k={k} />)}
      </section>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card data-fiche-month>
          <CardTitle
            hint={`Avis Google enregistrés dans ALTAIR. À la même date le mois dernier : ${m.previousSameDay}.`}
          >
            Avis reçus ce mois-ci
          </CardTitle>
          <div className="flex items-end gap-6">
            <div>
              <p className="text-xs text-muted">{mLong(m.month)}</p>
              <p className="num text-4xl font-bold" data-value>
                {formatFigure(f.monthFigure)}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted">Mois dernier (entier)</p>
              <p className="num text-2xl font-semibold text-muted">{formatFigure(f.prevFigure)}</p>
            </div>
          </div>
          <p className="mt-3 text-sm" data-fiche-ahead>
            {m.ahead > 0 ? (
              <span className="font-semibold text-success">
                {m.ahead} avis de plus qu&apos;à la même date le mois dernier.
              </span>
            ) : m.ahead < 0 ? (
              <span className="font-semibold text-danger">
                {-m.ahead} avis de moins qu&apos;à la même date le mois dernier.
              </span>
            ) : (
              <span className="text-muted">Autant d&apos;avis qu&apos;à la même date le mois dernier.</span>
            )}
          </p>
        </Card>
        <Card data-fiche-counter>
          <CardTitle hint="Estimation : si tous les prochains avis sont des 5 ★. Un avis 5 ★ fait baisser le compteur, un avis faible le fait remonter.">
            {c ? `Vers la note ${dec(c.next)}` : "Vers la note suivante"}
          </CardTitle>
          {!rating ? (
            <p className="text-sm text-muted">Donnée manquante : aucun avis Google enregistré.</p>
          ) : !c ? (
            <p className="text-sm font-semibold text-success">Note maximale atteinte : 5,0.</p>
          ) : (
            <>
              <p className="flex items-baseline gap-2">
                <span className="num text-4xl font-bold" data-value>
                  {c.needed}
                </span>
                <span className="text-sm text-muted">avis 5 ★ à obtenir</span>
              </p>
              {c.change !== null && (
                <p className="mt-2 text-sm" data-fiche-counter-change>
                  {c.change < 0 ? (
                    <span className="font-semibold text-success">
                      ↓ {-c.change} depuis le 1er du mois (il en fallait {c.atMonthStart}).
                    </span>
                  ) : c.change > 0 ? (
                    <span className="font-semibold text-danger">
                      ↑ {c.change} depuis le 1er du mois{c.atMonthStart ? ` (il en fallait ${c.atMonthStart})` : ""} :
                      un avis faible l&apos;a fait remonter.
                    </span>
                  ) : (
                    <span className="text-muted">Inchangé depuis le 1er du mois.</span>
                  )}
                </p>
              )}
              <p className="mt-2 text-xs text-muted">
                Note exacte{" "}
                {rating.average.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 2 })} sur{" "}
                {nombre(rating.total)} avis
                {rating.source === "google"
                  ? ` (relevée chez Google le ${fmtAt(rating.at!)})`
                  : " (avis lus par ALTAIR)"}
                .
                {c.monthsAtPace !== null
                  ? ` À votre rythme (${c.fivePerMonth} avis 5 ★ sur 30 jours) : environ ${c.monthsAtPace} mois.`
                  : ""}
              </p>
            </>
          )}
        </Card>
      </div>

      {linked && (
        <div className="mb-4 grid gap-4 lg:grid-cols-2">
          <Card data-fiche-months>
            <CardTitle hint="Vues de la fiche par mois : sur Google Maps et dans la recherche Google.">
              Vues par mois
            </CardTitle>
            {!f.months.length ? (
              <p className="text-sm text-muted">Donnée manquante : {f.missingReason}</p>
            ) : (
              <>
                <div className="flex h-44 items-end gap-1.5 overflow-x-auto overflow-y-hidden">
                  {f.months.map((x) => (
                    <div
                      key={x.month}
                      className="flex min-w-10 flex-1 flex-col items-center gap-1"
                      title={`${mLong(x.month)} : ${x.maps} sur Maps, ${x.search} en recherche`}
                    >
                      <div className="flex w-full max-w-10 flex-col justify-end" style={{ height: "8rem" }}>
                        <div
                          className="w-full rounded-t bg-accent/45"
                          style={{ height: `${(x.search / maxMonth) * 100}%` }}
                        />
                        <div className="w-full bg-accent" style={{ height: `${(x.maps / maxMonth) * 100}%` }} />
                      </div>
                      <span className="num text-xs font-semibold">{nombre(x.maps + x.search)}</span>
                      <span className="text-xs text-muted">{mLabel(x.month)}</span>
                    </div>
                  ))}
                </div>
                <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                  <span>
                    <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-accent align-middle" />
                    Google Maps
                  </span>
                  <span>
                    <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-accent/45 align-middle" />
                    Recherche Google
                  </span>
                  <span>Dernier mois : jusqu&apos;au {frDate(f.perfEnd!)}.</span>
                </p>
              </>
            )}
          </Card>
          <Card data-fiche-keywords>
            <CardTitle
              hint={
                f.keywordsMonth
                  ? `Recherches de ${mLong(f.keywordsMonth)} qui ont affiché votre fiche. Google masque le chiffre exact sous un seuil (« moins de … »).`
                  : "Recherches qui ont affiché votre fiche."
              }
            >
              Ce que les gens tapent
            </CardTitle>
            {!f.keywords.length ? (
              <p className="text-sm text-muted">
                Donnée manquante : {f.insights ? "Google n'a pas renvoyé de recherches." : f.missingReason}
              </p>
            ) : (
              <ul className="space-y-2">
                {f.keywords.map((k) => (
                  <li key={k.keyword} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-sm">
                    <div>
                      <p className="truncate">{k.keyword}</p>
                      <div className="mt-1 h-1.5 rounded-full bg-surface-2">
                        <div
                          className="h-1.5 rounded-full bg-accent"
                          style={{ width: `${((k.count ?? k.below ?? 0) / maxKw) * 100}%` }}
                        />
                      </div>
                    </div>
                    <span className="num text-xs font-semibold">
                      {k.count !== null ? k.count.toLocaleString("fr-FR") : `moins de ${k.below}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card data-fiche-stars>
          <CardTitle
            hint={`Avis Google des 12 derniers mois enregistrés dans ALTAIR (${f.starsCount}). ${f.responseRate.label} : ${f.responseRate.value === null ? "Donnée manquante" : formatFigure(f.responseRate)}.`}
          >
            Répartition des notes
          </CardTitle>
          {!f.starsCount ? (
            <p className="text-sm text-muted">Donnée manquante : aucun avis Google enregistré.</p>
          ) : (
            <ul className="space-y-1.5">
              {f.stars.map((x) => (
                <li key={x.stars} className="grid grid-cols-[2.5rem_1fr_3rem] items-center gap-2 text-sm">
                  <span className="text-muted">{x.stars} ★</span>
                  <div className="h-2 rounded-full bg-surface-2">
                    <div className="h-2 rounded-full bg-accent" style={{ width: `${(x.count / maxStar) * 100}%` }} />
                  </div>
                  <span className="num text-right text-xs">{x.count}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {linked && (
          <>
            <Card data-fiche-info>
              <CardTitle hint="Telle que Google l'affiche.">Ma fiche</CardTitle>
              {!f.info ? (
                <p className="text-sm text-muted">Donnée manquante : {f.infoReason}</p>
              ) : (
                <dl className="space-y-2 text-sm">
                  {(
                    [
                      ["Nom", f.info.title],
                      ["Catégories", f.info.categories.join(", ") || null],
                      ["Adresse", f.info.address],
                      ["Téléphone", f.info.phone],
                      ["Site", f.info.website],
                      ["Horaires", f.info.hours],
                    ] as const
                  ).map(([k, v]) => (
                    <div key={k} className="grid grid-cols-[6.5rem_1fr] gap-2">
                      <dt className="text-muted">{k}</dt>
                      <dd className={`min-w-0 [overflow-wrap:anywhere] ${v ? "" : "text-muted"}`}>
                        {v ?? "Non renseigné"}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </Card>
            <Card data-fiche-todo>
              <CardTitle hint="Une fiche complète remonte plus souvent dans Google Maps.">
                {f.completeness.pct === null ? "Fiche complète" : `Fiche complète à ${f.completeness.pct} %`}
              </CardTitle>
              {f.completeness.pct === null ? (
                <p className="text-sm text-muted">Donnée manquante : {f.infoReason}</p>
              ) : !f.completeness.todo.length ? (
                <p className="text-sm font-semibold text-success">Rien à compléter.</p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {f.completeness.todo.map((t) => (
                    <li key={t.label} className="flex gap-2">
                      <span aria-hidden className="text-danger">
                        ○
                      </span>
                      {t.label}
                    </li>
                  ))}
                  {f.completeness.done.map((t) => (
                    <li key={t.label} className="flex gap-2 text-muted">
                      <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                      {t.label}
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-xs text-muted">
                À compléter dans Google Business Profile ; voir aussi le{" "}
                <Link href={`/referencement?e=${est.id}`} className="underline">
                  Référencement
                </Link>
                .
              </p>
            </Card>
          </>
        )}
      </div>
    </Fragment>
  );
}
