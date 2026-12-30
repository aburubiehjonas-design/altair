import { deLieu } from "@/lib/format/lieu";
import { fr } from "@/lib/site/typo";
import type { Metadata } from "next";
import { LuDehors } from "@/components/ui/lu-dehors";
import { Fragment } from "react";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { headers } from "next/headers";
import { CheckCircle2, CircleAlert, ExternalLink } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { logged } from "@/lib/fallback";
import { publicOrigin } from "@/lib/http/public-origin";
import { getPresence, presenceCorrigee } from "@/lib/services/marketing/presence";
import { COPY_FIELDS, ISSUE_LABELS, PLATFORM_LABELS } from "@/lib/seo/presence";
import { FigureCard } from "@/components/finance/figure";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Label, PageHeader, Select } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { copyPresenceAction } from "./actions";
import { ChoixRestaurant } from "@/components/ui/choix-restaurant";

export const metadata: Metadata = { title: "Présence" };
const btn =
  "inline-flex h-11 items-center justify-center rounded-btn px-3 text-sm font-semibold disabled:opacity-50 lg:h-9";
const TONE = { manquant: "warning", different: "danger", a_verifier: "info" } as const;

export default async function PresencePage({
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
        <PageHeader eyebrow="Marketing · Google" title="Présence" />
        <EmptyState title="Aucun établissement accessible" />
      </>
    );
  const manage = hasPermission(s.ctx, "marketing.manage");
  const others = scope.establishments.filter((e) => e.id !== est.id);
  // Une saisie commencée pour un restaurant ne suit jamais vers un autre.
  return (
    <Fragment key={est.id}>
      <PageHeader
        eyebrow={`Marketing · Google · ${est.name}`}
        title="Présence"
        description="Vos infos exactes partout. Google et Facebook sont relus en direct et comparés à votre fiche ALTAIR ; les autres sites n'ouvrent pas leurs données aux restaurants, leur état vient de vos vérifications dans Référencement. Chaque lundi matin, ALTAIR vous prévient s'il reste une information importante à corriger."
      />
      <ChoixRestaurant page="/referencement/presence" establishments={scope.establishments} selected={est.id} />

      <LuDehors chez="Google et Facebook" cle={est.id} partie={() => Comparaison({ ctx: s.ctx, est: est.id })} />

      {manage && others.length > 0 && (
        <Card className="mb-6" data-copy>
          <CardTitle>Reprendre les infos d&apos;un autre établissement</CardTitle>
          <p className="mb-3 text-sm text-muted">
            Copie dans la fiche Référencement {deLieu(est.name)} les informations cochées. Le nom, l&apos;adresse et le
            téléphone ne se copient jamais. Rien n&apos;est envoyé à Google ni à Facebook : enregistrez ensuite chaque
            fiche sur sa page.
          </p>
          <ActionForm
            action={copyPresenceAction}
            hidden={{ to: est.id }}
            submit="Copier dans cet établissement"
            confirm={`Remplacer les informations cochées ${deLieu(est.name)} ? Ce qui y était écrit est perdu. Rien ne change sur Google ni sur Facebook.`}
            buttonClass={`${btn} bg-accent text-white shadow-accent hover:bg-accent-strong`}
          >
            <div className="mb-3 max-w-sm">
              <Label htmlFor="copy-from">Copier depuis</Label>
              <Select id="copy-from" name="from" defaultValue={others[0]!.id}>
                {others.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
            <fieldset className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <legend className="sr-only">Informations à copier</legend>
              {Object.entries(COPY_FIELDS).map(([code, label]) => (
                <label key={code} className="flex min-h-11 items-center gap-2 text-sm lg:min-h-0">
                  <input
                    type="checkbox"
                    name="fields"
                    value={code}
                    defaultChecked={code !== "website"}
                    className="h-4 w-4"
                  />
                  {label}
                </label>
              ))}
            </fieldset>
          </ActionForm>
        </Card>
      )}

      <Card>
        <CardTitle>Les autres plateformes</CardTitle>
        <p className="text-sm text-muted">
          Apple Plans, Bing, Tripadvisor, TheFork et les annuaires n&apos;ouvrent aucune API aux restaurants : personne
          ne peut y écrire automatiquement sans passer par un revendeur payant. Bing reprend votre fiche Google depuis
          son espace («&nbsp;Importer depuis Google&nbsp;»). Pour les autres, ALTAIR vous donne une fiche texte à copier
          et suit ce que vous avez vérifié, dans{" "}
          <Link href={`/referencement?e=${est.id}#sites`} className="text-accent underline underline-offset-2">
            Référencement
          </Link>
          .
        </p>
      </Card>
    </Fragment>
  );
}

/** Note et écarts : Google et Facebook sont relus en direct. */
async function Comparaison({ ctx, est }: { ctx: AccessContext; est: string }) {
  const p = await getPresence(ctx, est, todayParis(), publicOrigin(await headers()));
  await presenceCorrigee(ctx, est, p.issues).catch(logged("presence-corrigee", 0));
  const manage = hasPermission(ctx, "marketing.manage");
  return (
    <>
      <div className="mb-6 grid grid-cols-1 items-start gap-4 lg:grid-cols-[280px_1fr]">
        <div>
          <h2 className="sr-only">Chiffres clés</h2>
          <FigureCard figure={p.score} emphasis />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" data-platforms>
          {p.platforms.map((pl) => (
            <Card key={pl.platform} data-platform={pl.platform}>
              <CardTitle hint={pl.linked ? `${pl.earned} / ${pl.total} points` : undefined}>
                {PLATFORM_LABELS[pl.platform]}
              </CardTitle>
              {!pl.linked ? (
                <p className="text-sm text-muted">
                  {pl.platform === "sites" ? (
                    <>
                      Aucun site vérifié.{" "}
                      <Link href={`/referencement?e=${est}#sites`} className="text-accent underline underline-offset-2">
                        Cocher vos sites
                      </Link>
                    </>
                  ) : (
                    <>
                      Pas relié.{" "}
                      <LienIci href="/administration/connexions" className="text-accent underline underline-offset-2">
                        Relier
                      </LienIci>
                    </>
                  )}
                </p>
              ) : pl.issues.length === 0 ? (
                <p className="flex items-center gap-1 text-sm text-success">
                  <CheckCircle2 className="h-4 w-4" aria-hidden /> Tout est exact
                </p>
              ) : (
                <p className="text-sm text-warning">
                  {pl.issues.length} point{pl.issues.length > 1 ? "s" : ""} à corriger
                </p>
              )}
            </Card>
          ))}
        </div>
      </div>

      <Card className="mb-6" data-presence-issues>
        <CardTitle hint={p.issues.length ? "les plus importantes d'abord" : undefined}>
          Recommandations et alertes
        </CardTitle>
        {p.issues.length === 0 && !p.platforms.some((pl) => pl.linked) ? (
          <p className="text-sm text-muted">
            Rien à comparer pour l&apos;instant : reliez Google ou Facebook, ou cochez vos sites.
          </p>
        ) : p.issues.length === 0 ? (
          <p className="text-sm text-success">
            Rien à corriger. Pensez à revérifier vos sites après chaque changement d&apos;horaires ou de téléphone.
          </p>
        ) : (
          <ul className="space-y-3">
            {p.issues.map((x) => (
              <li key={x.code} data-issue={x.code} className="flex items-start gap-2 text-sm">
                <CircleAlert
                  className={`mt-0.5 h-4 w-4 shrink-0 ${x.weight === 3 ? "text-danger" : "text-warning"}`}
                  aria-hidden
                />
                <span className="min-w-0">
                  <b>{x.label}</b> {/* « TheFork à vérifier » le dit déjà. */}
                  {x.kind !== "a_verifier" && <Badge tone={TONE[x.kind]}>{ISSUE_LABELS[x.kind]}</Badge>}
                  <span className="block text-muted">{fr(x.advice)}</span>
                  {x.external ? (
                    <>
                      <a
                        href={x.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-6 items-center gap-1 text-accent underline underline-offset-2"
                      >
                        Ouvrir le site <ExternalLink className="h-3 w-3" aria-hidden />
                      </a>
                      {manage && (
                        <Link
                          href={`/referencement?e=${est}#sites`}
                          className="ml-4 inline-flex min-h-6 items-center text-accent underline underline-offset-2"
                        >
                          Noter comme vérifié
                        </Link>
                      )}
                    </>
                  ) : (
                    <Link href={x.href} className="text-accent underline underline-offset-2">
                      Corriger
                    </Link>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
