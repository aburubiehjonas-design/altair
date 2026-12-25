import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { publicOrigin } from "@/lib/http/public-origin";
import { getKeywordPlan } from "@/lib/services/marketing/keywords";
import { SOURCE_LABELS, STATUS_LABELS, searchesText, type KeywordStatus } from "@/lib/seo/keyword-plan";
import { monthLabel } from "@/lib/reputation/trend";
import { FigureCard } from "@/components/finance/figure";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { loadScope } from "../../scope-data";
import { toggleKeywordAction } from "./actions";
import { RestaurantLink } from "@/components/ui/restaurant-link";

export const metadata: Metadata = { title: "Mots-clés" };
const btn =
  "inline-flex h-11 items-center justify-center rounded-btn px-3 text-sm font-semibold disabled:opacity-50 lg:h-9";
const TONES: Record<KeywordStatus, "success" | "info" | "warning"> = {
  trouve: "success",
  travaille: "info",
  a_travailler: "warning",
};

export default async function MotsClesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection);
  if (!est)
    return (
      <>
        <PageHeader eyebrow="Marketing · Google" title="Mots-clés" />
        <EmptyState title="Aucun établissement accessible" />
      </>
    );
  const h = await headers();
  const k = await getKeywordPlan(s.ctx, est.id, todayParis(), publicOrigin(h));
  const manage = hasPermission(s.ctx, "marketing.manage");
  const months = k.plan.months.slice(-6);
  const full = k.chosen.length >= k.chosenMax;
  // Une saisie commencée pour un restaurant ne suit jamais vers un autre.
  return (
    <Fragment key={est.id}>
      <PageHeader
        eyebrow="Marketing · Google"
        title="Mots-clés"
        meta={`${est.name} · les recherches à viser autour de chez vous, tirées de vos vraies données (quartier, cuisine, plats et thèmes cités dans vos avis, recherches Google qui ont montré votre fiche). Le suivi montre combien de fois Google a affiché votre fiche pour chaque recherche, mois par mois : ce n'est pas une position.`}
      />
      {scope.establishments.length > 1 && (
        <nav aria-label="Établissement" className="mb-4 flex flex-wrap gap-2">
          {scope.establishments.map((e) => (
            <RestaurantLink
              key={e.id}
              href={`/referencement/mots-cles?e=${e.id}`}
              aria-current={e.id === est.id ? "true" : undefined}
              className={`inline-flex min-h-11 items-center rounded-full border px-3 py-1.5 text-sm lg:min-h-0 ${e.id === est.id ? "border-accent bg-accent-soft font-medium text-accent" : "border-border bg-surface hover:border-border-strong"}`}
            >
              {e.name}
            </RestaurantLink>
          ))}
        </nav>
      )}

      <div className="mb-6 grid grid-cols-1 items-start gap-4 lg:grid-cols-[280px_1fr]">
        <div className="space-y-4">
          <div>
            <h2 className="sr-only">Chiffres clés</h2>
            <FigureCard figure={k.scoreFigure} emphasis />
          </div>
          <FigureCard figure={k.views} />
        </div>
        <Card data-score-parts>
          <CardTitle hint={`${pluriel(k.score.earned, "point")} sur ${k.score.total}`}>
            Votre score SEO local en détail
          </CardTitle>
          <ul className="space-y-3">
            {k.score.parts.map((p) => (
              <li key={p.code} data-part={p.code} className="text-sm">
                <div className="flex items-center justify-between gap-2">
                  <b>{p.label}</b>
                  <span className="tabular-nums text-muted">
                    {p.earned} / {p.total}
                  </span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                  <div className="h-full rounded-full bg-accent" style={{ width: `${(p.earned * 100) / p.total}%` }} />
                </div>
                {p.earned < p.total && (
                  <p className="mt-1 text-muted">
                    {p.advice}{" "}
                    {lienOuvrable(s.ctx, p.href) && (
                      <Link href={`${p.href}?e=${est.id}`} className="text-accent underline">
                        Ouvrir
                      </Link>
                    )}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {k.googlePending && (
        <div className="mb-4" data-google-pending>
          <Alert tone="info" title="Fiche Google reliée, premiers chiffres en attente">
            {k.googlePending.error
              ? `Dernière réponse de Google : ${k.googlePending.error} `
              : "ALTAIR les lit une fois par jour. "}
            En attendant, le plan est tiré de vos autres données.
          </Alert>
        </div>
      )}

      {!k.googleLinked && (
        <div className="mb-4">
          <Alert tone="info" title="Fiche Google pas encore reliée">
            Reliez votre fiche Google dans Réglages › Connexions : ALTAIR relèvera alors chaque mois les recherches qui
            montrent votre fiche. En attendant, le plan est tiré de vos autres données.{" "}
            <Link href="/administration/connexions" className="text-accent underline">
              Relier Google
            </Link>
          </Alert>
        </div>
      )}

      <Card className="mb-6" data-keyword-plan>
        <CardTitle
          hint={`${pluriel(k.chosen.length, "mot-clé choisi")} sur ${k.chosenMax} · ${pluriel(k.plan.keywords.length, "proposition")}`}
        >
          Votre plan de mots-clés
        </CardTitle>
        {k.plan.keywords.length === 0 ? (
          <p className="text-sm text-muted">
            Renseignez la ville de l&apos;établissement et vos cuisines dans la fiche{" "}
            <Link href={`/referencement?e=${est.id}`} className="text-accent underline">
              Référencement
            </Link>{" "}
            : le plan se remplit tout seul.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {k.plan.keywords.map((kw) => (
              <li key={kw.keyword} className="py-3" data-keyword={kw.keyword}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold">{kw.keyword}</p>
                    <p className="mt-0.5 flex flex-wrap gap-1.5 text-xs text-muted">
                      {kw.chosen && <Badge tone="accent">Choisi par vous</Badge>}
                      <Badge tone={TONES[kw.status]}>{STATUS_LABELS[kw.status]}</Badge>
                      {kw.sources.map((src) => (
                        <span key={src}>{SOURCE_LABELS[src]}</span>
                      ))}
                    </p>
                  </div>
                  {manage && !kw.chosen && full ? (
                    <span className="text-xs text-muted">Retirez un mot-clé pour en ajouter un</span>
                  ) : (
                    manage && (
                      <ActionForm
                        action={toggleKeywordAction}
                        hidden={{ establishmentId: est.id, keyword: kw.keyword, on: kw.chosen ? "0" : "1" }}
                        submit={kw.chosen ? "Retirer" : "Ajouter à mes mots-clés"}
                        buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 ${kw.chosen ? "text-muted" : ""}`}
                      />
                    )
                  )}
                </div>
                {kw.caution && (
                  <p className="mt-2 text-xs text-warning" data-caution={kw.caution}>
                    {kw.caution === "nom"
                      ? "Peut-être le nom d'un autre restaurant ou d'une rue. À ajouter seulement si ces mots parlent bien de vous : ALTAIR les reprendrait dans vos actualités Google."
                      : "Google comprend tout seul « près de moi » : inutile de l'écrire."}
                  </p>
                )}
                {months.length > 0 && !kw.months.slice(-6).some((m) => searchesText(m)) && (
                  <p className="mt-2 text-xs text-muted">
                    Pas encore dans les recherches relevées par Google ces derniers mois.
                  </p>
                )}
                {kw.months.slice(-6).some((m) => searchesText(m)) && (
                  <dl className="mt-2 grid grid-cols-3 gap-1 text-xs sm:grid-cols-6" aria-label="Recherches par mois">
                    {kw.months.slice(-6).map((m) => {
                      const t = searchesText(m);
                      return (
                        <div key={m.month} className="rounded-btn bg-surface-2 px-2 py-1">
                          <dt className="text-muted">{monthLabel(m.month)}</dt>
                          <dd className={`tabular-nums ${t ? "font-semibold" : "text-muted"}`}>
                            {t ?? <span title="Pas dans les recherches que Google a relevées ce mois-là">—</span>}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                )}
                <p className="mt-2 text-xs text-muted">
                  {kw.inDescription ? "Dans la description" : "Pas encore dans la description"} ·{" "}
                  {kw.inPosts ? "dans une actualité Google récente" : "dans aucune actualité Google récente"}
                  {kw.matchedSearch && kw.matchedSearch !== kw.keyword && <> · suivi sur « {kw.matchedSearch} »</>}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {k.plan.branded.length > 0 && (
        <Card className="mb-6" data-branded>
          <CardTitle hint={k.plan.months.length ? monthLabel(k.plan.months[k.plan.months.length - 1]!) : undefined}>
            Recherches sur votre nom
          </CardTitle>
          <p className="mb-2 text-sm text-muted">Ces clients vous connaissent déjà : la notoriété, mois après mois.</p>
          <ul className="flex flex-wrap gap-2 text-sm">
            {k.plan.branded.map((b) => (
              <li key={b.keyword} className="rounded-full border border-border px-3 py-1">
                {b.keyword} · <b className="tabular-nums">{searchesText(b) ?? "—"}</b>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <CardTitle>Comment travailler un mot-clé</CardTitle>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>
            Ajoutez-le à vos mots-clés (15 au plus) : ALTAIR le reprend dans vos actualités Google, à tour de rôle.
          </li>
          <li>Glissez-le une fois, naturellement, dans la description de votre fiche Google.</li>
          <li>Demandez des avis : les mots de vos clients comptent aussi pour Google.</li>
          <li>Revenez le mois suivant : la colonne du mois dit si Google montre votre fiche sur cette recherche.</li>
        </ol>
      </Card>
    </Fragment>
  );
}
