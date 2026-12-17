import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { CheckCircle2, CircleAlert, ExternalLink } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getVisibility } from "@/lib/services/marketing/visibility";
import { NAP_FIELDS, NAP_LABELS, DAY_SHORT, hoursLine } from "@/lib/seo/consistency";
import { publicOrigin } from "@/lib/http/public-origin";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { CopyButton } from "@/components/ui/copy-button";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { checkSiteAction, publicPageAction, weeklyTaskAction } from "./actions";

export const metadata: Metadata = { title: "Visible partout" };
const btn =
  "inline-flex h-11 items-center justify-center rounded-btn px-3 text-sm font-semibold disabled:opacity-50 lg:h-9";
const ghost = `${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`;
const primary = `${btn} bg-accent text-white shadow-accent hover:bg-accent-strong`;
const day = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit" });

/**
 * Marketing › Google › Partout (v0.398) : la semaine à faire, les mêmes infos partout (Google comparé tout seul, autres
 * sites d'un geste) et la page publique du restaurant. Écran court, boutons explicites (demande du porteur : un serveur
 * doit pouvoir s'en occuper).
 */
export default async function PartoutPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection);
  if (!est)
    return (
      <>
        <PageHeader eyebrow="Marketing · Google" title="Visible partout" />
        <EmptyState title="Aucun établissement accessible" />
      </>
    );
  const v = await getVisibility(s.ctx, est.id, todayParis(), publicOrigin(await headers()));
  const manage = hasPermission(s.ctx, "marketing.manage");
  const hid = { establishmentId: est.id };
  const todo = v.tasks.filter((t) => !t.done),
    done = v.tasks.filter((t) => t.done);
  const go = (h: string) => {
    const [p, hash] = h.split("#");
    return `${p || "/referencement/partout"}?e=${est.id}${hash ? `#${hash}` : ""}`;
  };
  const gBad = v.google.fields?.filter((f) => f.state !== "identique") ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Marketing · Google"
        title="Visible partout"
        description={`${est.name} · mêmes infos partout, une page à vous, la liste de la semaine.`}
      />
      {scope.establishments.length > 1 && (
        <nav aria-label="Établissement" className="mb-4 flex flex-wrap gap-2">
          {scope.establishments.map((e) => (
            <Link
              key={e.id}
              href={`/referencement/partout?e=${e.id}`}
              className={`rounded-full border px-3 py-1.5 text-sm ${e.id === est.id ? "border-accent bg-accent-soft font-medium text-accent" : "border-border bg-surface hover:border-border-strong"}`}
            >
              {e.name}
            </Link>
          ))}
        </nav>
      )}

      <div className="grid grid-cols-1 gap-6">
        <Card data-weekly>
          <CardTitle
            hint={
              v.hasKeywords
                ? `D'après vos recherches Google (${v.keywordsMonth})`
                : "Recherches Google : Donnée manquante (fiche Google non reliée ou pas encore relevée)"
            }
          >
            Cette semaine
          </CardTitle>
          {todo.length === 0 && <p className="text-sm text-success">Tout est fait cette semaine.</p>}
          <ul className="space-y-2">
            {todo.map((t) => (
              <li
                key={t.code}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-2/60 p-3"
                data-task={t.code}
              >
                <div className="min-w-0 text-sm">
                  <p className="font-medium">{t.label}</p>
                  {t.detail && <p className="text-xs text-muted">{t.detail}</p>}
                </div>
                <div className="flex gap-2">
                  {t.external ? (
                    <a href={t.href} target="_blank" rel="noopener noreferrer" className={ghost}>
                      Ouvrir
                      <ExternalLink className="ml-1 h-3.5 w-3.5" aria-hidden />
                    </a>
                  ) : (
                    <Link href={go(t.href)} className={ghost}>
                      Ouvrir
                    </Link>
                  )}
                  {manage && (
                    <ActionForm
                      action={weeklyTaskAction}
                      hidden={{ ...hid, code: t.code, done: "1" }}
                      submit="Fait"
                      buttonClass={primary}
                      className="space-y-0"
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
          {done.length > 0 && (
            <ul className="mt-3 space-y-1">
              {done.map((t) => (
                <li
                  key={t.code}
                  className="flex items-center justify-between gap-2 text-sm text-muted"
                  data-task-done={t.code}
                >
                  <span className="line-through">{t.label}</span>
                  {manage && (
                    <ActionForm
                      action={weeklyTaskAction}
                      hidden={{ ...hid, code: t.code, done: "0" }}
                      submit="Annuler"
                      buttonClass="text-xs text-accent hover:underline"
                      className="space-y-0"
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card id="coherence" data-coherence>
          <CardTitle hint="Nom, adresse, téléphone, site, horaires">Mêmes infos partout</CardTitle>
          <details className="mb-3 rounded-xl border border-border bg-surface-2/60 p-3 text-xs">
            <summary className="cursor-pointer font-medium">Vos infos de référence</summary>
            <dl className="mt-2 space-y-1">
              {NAP_FIELDS.map((f) => {
                const val = f === "hours" ? hoursLine(v.reference.hours) : v.reference[f];
                return (
                  <div key={f} className="flex gap-2">
                    <dt className="w-20 shrink-0 text-muted">{NAP_LABELS[f]}</dt>
                    <dd className={val ? "" : "text-warning"}>{val ?? "Donnée manquante"}</dd>
                  </div>
                );
              })}
            </dl>
            <Link href={`/referencement?e=${est.id}#fiche`} className="mt-2 inline-block text-accent hover:underline">
              Modifier
            </Link>
          </details>

          <div className="rounded-xl border border-border p-3" data-site="google">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">Google</p>
              {!v.google.linked ? (
                <Link href="/reputation/google" className="text-sm text-accent hover:underline">
                  Relier Google
                </Link>
              ) : v.google.error ? (
                <Badge tone="warning">Illisible pour le moment</Badge>
              ) : gBad.length === 0 ? (
                <Badge tone="success">
                  <CheckCircle2 className="h-3 w-3" aria-hidden />
                  Identique
                </Badge>
              ) : (
                <Badge tone="danger">
                  <CircleAlert className="h-3 w-3" aria-hidden />
                  {gBad.length} à corriger
                </Badge>
              )}
            </div>
            {v.google.linked && !v.google.error && (
              <p className="mt-1 text-xs text-muted">Comparé tout seul à chaque ouverture.</p>
            )}
            {gBad.length > 0 && (
              <ul className="mt-2 space-y-1.5 text-xs" data-google-diff>
                {gBad.map((f) => (
                  <li key={f.field} data-field={f.field}>
                    <b>{NAP_LABELS[f.field]}</b>
                    {f.days ? ` (${f.days.map((d) => DAY_SHORT[d]).join(", ")})` : ""} ·{" "}
                    {f.state === "absent_site"
                      ? "absent sur Google"
                      : f.state === "absent_reference"
                        ? "absent dans ALTAIR"
                        : "différent"}
                    <span className="block text-muted">ALTAIR : {f.reference ?? "—"}</span>
                    <span className="block text-muted">Google : {f.site ?? "—"}</span>
                  </li>
                ))}
              </ul>
            )}
            {gBad.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                <Link href={`/referencement?e=${est.id}#fiche`} className={ghost}>
                  Corriger sur Google
                </Link>
                {gBad.some((f) => f.field === "name" || f.field === "address") && (
                  <a href="https://business.google.com/" target="_blank" rel="noopener noreferrer" className={ghost}>
                    Nom ou adresse
                    <ExternalLink className="ml-1 h-3.5 w-3.5" aria-hidden />
                  </a>
                )}
              </div>
            )}
          </div>

          {v.sites.length === 0 ? (
            <p className="mt-3 text-sm text-muted">
              Aucun autre site.{" "}
              <Link href={`/referencement?e=${est.id}#sites`} className="text-accent hover:underline">
                Ajouter des sites
              </Link>
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {v.sites.map((x) => (
                <li
                  key={x.code}
                  className="rounded-xl border border-border p-3"
                  data-site={x.code}
                  data-check={x.check}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <a
                      href={x.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 text-sm font-medium hover:text-accent"
                    >
                      {x.label}
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    </a>
                    {x.check === "ok" ? (
                      <Badge tone="success">
                        <CheckCircle2 className="h-3 w-3" aria-hidden />
                        Identique{x.checkedAt ? ` · ${day(x.checkedAt)}` : ""}
                      </Badge>
                    ) : x.check === "a_corriger" ? (
                      <Badge tone="danger">À corriger : {x.mismatches.map((m) => NAP_LABELS[m]).join(", ")}</Badge>
                    ) : (
                      <Badge tone="warning">À vérifier</Badge>
                    )}
                  </div>
                  {x.code === "bing" && x.check !== "ok" && (
                    <p className="mt-1 text-xs text-muted">Astuce : sur Bing Places, « Importer depuis Google ».</p>
                  )}
                  {manage && x.check !== "ok" && (
                    <div className="mt-2 flex flex-wrap items-start gap-2">
                      {x.check === "a_corriger" && (
                        <a href={x.fixUrl} target="_blank" rel="noopener noreferrer" className={ghost}>
                          Corriger
                          <ExternalLink className="ml-1 h-3.5 w-3.5" aria-hidden />
                        </a>
                      )}
                      <ActionForm
                        action={checkSiteAction}
                        hidden={{ ...hid, directory: x.code }}
                        submit={x.check === "a_corriger" ? "Corrigé" : "Identique"}
                        buttonClass={primary}
                        className="space-y-0"
                      />
                      <details className="text-sm">
                        <summary className={`${ghost} cursor-pointer list-none`}>Différent</summary>
                        <ActionForm
                          action={checkSiteAction}
                          hidden={{ ...hid, directory: x.code }}
                          submit="Enregistrer"
                          buttonClass={ghost}
                          className="mt-2 space-y-2"
                        >
                          <div className="flex flex-wrap gap-2">
                            {NAP_FIELDS.map((f) => (
                              <label
                                key={f}
                                className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5"
                              >
                                <input
                                  type="checkbox"
                                  name="diff"
                                  value={f}
                                  defaultChecked={x.mismatches.includes(f)}
                                />
                                {NAP_LABELS[f]}
                              </label>
                            ))}
                          </div>
                        </ActionForm>
                      </details>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card id="page" data-public-page>
          <CardTitle hint="Trouvée sur Google · carte, horaires et réservation à jour tout seuls">
            Ma page restaurant
          </CardTitle>
          {v.publicPage.enabled && v.publicPage.url ? (
            <div className="space-y-3">
              <p className="flex flex-wrap items-center gap-2 break-all text-sm">
                <Badge tone="success">En ligne</Badge>
                <span data-public-url>{v.publicPage.url}</span>
                <CopyButton text={v.publicPage.url} />
              </p>
              <div className="flex flex-wrap gap-2">
                <a href={v.publicPage.url} target="_blank" rel="noopener noreferrer" className={ghost}>
                  Voir
                  <ExternalLink className="ml-1 h-3.5 w-3.5" aria-hidden />
                </a>
                {manage && (
                  <ActionForm
                    action={publicPageAction}
                    hidden={{ ...hid, enabled: "0" }}
                    submit="Retirer"
                    buttonClass={`${ghost} text-muted`}
                    className="space-y-0"
                    confirm="Retirer la page du restaurant ?"
                  />
                )}
              </div>
              {!v.reference.website && (
                <p className="text-xs text-muted">
                  Pas de site ? Mettez cette adresse comme site sur Google et partout.
                </p>
              )}
            </div>
          ) : manage ? (
            <ActionForm
              action={publicPageAction}
              hidden={{ ...hid, enabled: "1" }}
              submit="Mettre en ligne"
              buttonClass={primary}
              className="space-y-2"
            />
          ) : (
            <p className="text-sm text-muted">Pas en ligne.</p>
          )}
        </Card>
      </div>
    </>
  );
}
