import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { COSTS, DIRECTORY_CATEGORIES, STATE_LABELS } from "@/lib/seo/directories";
import { CopyButton } from "@/components/ui/copy-button";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { markListingAction } from "./actions";
import { PhoneFold } from "@/components/ui/phone-fold";
import { pluriel } from "@/lib/format/pluriel";
import { btn, FIELD_LABELS, fieldValue, STATUS_FILTERS, stamp } from "./referencement-commun";
import type { SeoPageData } from "./referencement-donnees";

/** Les sites où inscrire le restaurant. */
export function DirectoryList({
  cat,
  count,
  est,
  g,
  href,
  i,
  manage,
  pg,
  statut,
}: {
  cat: SeoPageData["cat"];
  count: SeoPageData["count"];
  est: SeoPageData["est"];
  g: SeoPageData["g"];
  href: SeoPageData["href"];
  i: SeoPageData["i"];
  manage: SeoPageData["manage"];
  pg: SeoPageData["pg"];
  statut: SeoPageData["statut"];
}) {
  return (
    <div className="mt-6">
      <PhoneFold label={`Où inscrire le restaurant (${g.directories.length} sites)`}>
        <Card className="min-w-0" data-directories id="sites">
          <CardTitle
            hint={`${g.directories.length} sites · ${pluriel(count("inscrit"), "inscrit")} · ${count("a_faire")} à faire · ${count("a_mettre_a_jour")} à mettre à jour`}
          >
            Où inscrire le restaurant
          </CardTitle>
          <p className="mb-3 text-xs text-muted">
            État suivi automatiquement : un site est «&nbsp;détecté&nbsp;» dès qu&apos;un autre module le prouve (lien
            enregistré, bouton Réserver, avis reçus, compte relié) et passe «&nbsp;à mettre à jour&nbsp;» dès que le
            nom, l&apos;adresse, le téléphone ou le site changent. Les informations à coller sont reprises de votre
            fiche : rien à ressaisir. Contenu vérifié le 01/12/2026.
          </p>
          <nav aria-label="Catégorie" className="mb-2 flex flex-wrap gap-2">
            {[{ code: "", label: "Toutes" }, ...DIRECTORY_CATEGORIES].map((c) => (
              <Link
                key={c.code || "all"}
                href={href({ cat: c.code, p: 1 })}
                aria-current={cat === c.code ? "true" : undefined}
                className={`inline-flex min-h-11 items-center rounded-full border px-3 py-1.5 text-sm lg:min-h-0 ${cat === c.code ? "border-accent bg-accent-soft font-medium text-accent" : "border-border bg-surface hover:border-border-strong"}`}
              >
                {c.label}
              </Link>
            ))}
          </nav>
          <nav aria-label="État" className="mb-4 flex flex-wrap gap-2">
            {STATUS_FILTERS.map((f) => (
              <Link
                key={f.code || "all"}
                href={href({ statut: f.code, p: 1 })}
                aria-current={statut === f.code ? "true" : undefined}
                className={`inline-flex min-h-11 items-center rounded-full border px-3 py-1 text-xs lg:min-h-0 ${statut === f.code ? "border-accent bg-accent-soft font-medium text-accent" : "border-border bg-surface hover:border-border-strong text-muted"}`}
              >
                {f.label}
              </Link>
            ))}
          </nav>
          {pg.items.length === 0 ? (
            <p className="text-sm text-muted">Aucun site dans ce filtre.</p>
          ) : (
            <ul className="space-y-3">
              {pg.items.map(({ def: d, row: l, detection, state, url }) => {
                const st = STATE_LABELS[state],
                  cost = COSTS[d.cost];
                return (
                  <li
                    key={d.code}
                    className="rounded-xl border border-border bg-surface-2/60 p-4"
                    data-directory={d.code}
                    data-state={state}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <a
                        href={url ?? d.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex min-h-11 items-center gap-1 text-sm font-medium hover:text-accent lg:min-h-0"
                      >
                        {d.label}
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                      </a>
                      <span className="flex flex-wrap gap-1.5">
                        <Badge tone={cost.tone} title={d.costNote} className="whitespace-normal!">
                          {cost.label}
                        </Badge>
                        <Badge tone={st.tone}>{st.label}</Badge>
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted">{d.why}</p>
                    {l && l.status !== "absent" && (
                      <p className="mt-1 text-xs text-muted">
                        Vérifié le {stamp(l.checkedAt)}
                        {l.stale ? " · nom, adresse, téléphone ou site ont changé depuis" : ""}
                      </p>
                    )}
                    {!l && detection && (
                      <p className="mt-1 text-xs text-muted">Détecté automatiquement : {detection.evidence}.</p>
                    )}
                    <details className="mt-2 text-sm">
                      <summary className="cursor-pointer text-accent">
                        Comment s&apos;inscrire et infos à copier
                      </summary>
                      <p className="mt-2 text-xs">
                        <b>Coût :</b> {d.costNote}
                      </p>
                      <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs">
                        {d.steps.map((x) => (
                          <li key={x}>{x}</li>
                        ))}
                      </ol>
                      <p className="mt-2 text-xs">
                        <a
                          href={d.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-accent underline underline-offset-2"
                        >
                          Lien officiel : {d.url}
                        </a>
                      </p>
                      <div className="mt-2 space-y-1.5 rounded-xl border border-border bg-surface p-3 text-xs">
                        {d.fields.map((f) => {
                          const v = fieldValue(f, i);
                          return (
                            <div key={f} className="flex items-start justify-between gap-2">
                              <dl className="min-w-0">
                                <dt className="font-medium">{FIELD_LABELS[f]}</dt>
                                <dd className={`whitespace-pre-line break-words ${v ? "" : "text-warning"}`}>
                                  {v ?? "Donnée manquante"}
                                </dd>
                              </dl>
                              {v && <CopyButton text={v} />}
                            </div>
                          );
                        })}
                      </div>
                      <p className="mt-2 text-xs text-muted">Synchronisation : {d.api.note}</p>
                    </details>
                    {manage && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <ActionForm
                          action={markListingAction}
                          hidden={{ establishmentId: est.id, directory: d.code, status: "en_ligne", url: url ?? "" }}
                          submit={state === "a_mettre_a_jour" ? "Corrigé" : "Inscrit et à jour"}
                          buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
                        />
                        {state !== "a_faire" && state !== "non_concerne" && (
                          <ActionForm
                            action={markListingAction}
                            hidden={{ establishmentId: est.id, directory: d.code, status: "absent" }}
                            submit="Pas inscrit"
                            buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 text-muted`}
                          />
                        )}
                        {state !== "non_concerne" ? (
                          <ActionForm
                            action={markListingAction}
                            hidden={{ establishmentId: est.id, directory: d.code, status: "non_concerne" }}
                            submit="Non concerné"
                            buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 text-muted`}
                          />
                        ) : (
                          <ActionForm
                            action={markListingAction}
                            hidden={{ establishmentId: est.id, directory: d.code, status: "absent" }}
                            submit="Remettre à faire"
                            buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 text-muted`}
                          />
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {pg.pages > 1 && (
            <nav aria-label="Pages" className="mt-4 flex flex-wrap items-center gap-2" data-pagination>
              {pg.current > 1 && (
                <Link
                  href={href({ p: pg.current - 1 })}
                  className="rounded-btn border border-border bg-surface px-3 py-1.5 text-sm font-medium shadow-xs hover:border-border-strong hover:bg-surface-2"
                >
                  Précédente
                </Link>
              )}
              {Array.from({ length: pg.pages }, (_, k) => k + 1).map((n) => (
                <Link
                  key={n}
                  href={href({ p: n })}
                  aria-current={n === pg.current ? "page" : undefined}
                  className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-btn border px-3 py-1.5 text-sm lg:min-h-0 lg:min-w-0 ${n === pg.current ? "border-accent bg-accent-soft font-medium text-accent" : "border-border bg-surface hover:border-border-strong"}`}
                >
                  {n}
                </Link>
              ))}
              {pg.current < pg.pages && (
                <Link
                  href={href({ p: pg.current + 1 })}
                  className="rounded-btn border border-border bg-surface px-3 py-1.5 text-sm font-medium shadow-xs hover:border-border-strong hover:bg-surface-2"
                >
                  Suivante
                </Link>
              )}
            </nav>
          )}
          <p className="mt-3 text-xs text-muted">
            La fiche Google reliée est relue automatiquement (Réglages ›{" "}
            <LienIci href="/administration/connexions" className="text-accent underline underline-offset-2">
              Connexions
            </LienIci>
            ). Les positions dans Google ne sont pas lues : Search Console n&apos;est pas relié.
          </p>
        </Card>
      </PhoneFold>
    </div>
  );
}
