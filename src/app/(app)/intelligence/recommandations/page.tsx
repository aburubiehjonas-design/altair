import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, ChevronRight, EyeOff, Lightbulb } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { listRecommendations } from "@/lib/services/steering/recommendations";
import { RECO_DISCLAIMER, RECO_DOMAIN_LABEL, RECO_SEVERITY_LABEL, type RecoDomain } from "@/lib/intelligence/rules";
import { formatEUR } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { FigureInline } from "@/components/finance/figure";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  PageHeader,
  Select,
  buttonClass,
} from "@/components/ui/primitives";
import { hasPermission } from "@/lib/auth/permissions";
import { ActionForm } from "@/components/ui/action-form";
import { loadScope } from "../../scope-data";
import { dismissRecoAction, prepareNegotiationAction, preparePriceChangeAction, restoreRecoAction } from "../actions";
import { DISMISS_DAYS, RECO_DECIDE, recoDomain } from "@/lib/intelligence/follow-up";
import { AI_ACTION_STATUS_LABEL } from "@/lib/intelligence/actions";
import { canDecideKind } from "@/lib/services/steering/ai-actions";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Recommandations" };

const DOMAINS: RecoDomain[] = ["achats", "carte", "ventes", "budget"];
const CONFIDENCE = { haute: "Confiance haute", moyenne: "Confiance moyenne", faible: "Confiance faible" } as const;

export default async function RecommendationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("ai.use");
  const scope = await loadScope(s.ctx, await searchParams);
  const r = await listRecommendations(s.ctx, scope.establishmentIds, todayParis());
  const canPrepare = hasPermission(s.ctx, "purchases.manage");
  const canPrice = canDecideKind(s.ctx, "price_change");
  /** Recommandation d'achat → e-mail de négociation (hausse ou offre), d'après son identifiant « achats.<type>.<produit> ». */
  const negotiation = (id: string) => {
    const m = /^achats\.(hausse|offre)\.([0-9a-f-]{36})$/.exec(id);
    return m ? { reason: m[1]!, item: m[2]! } : null;
  };
  const canDecide = (id: string) => {
    const d = recoDomain(id);
    return !!d && RECO_DECIDE[d].every((p) => hasPermission(s.ctx, p));
  };
  const frDate = (d: string) => d.slice(0, 10).split("-").reverse().join("/");
  const urgent = r.items.filter((x) => x.severity !== "conseil").length;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Intelligence"
        title="Recommandations"
        description="Ce qu'ALTAIR propose d'améliorer, calculé à partir de vos achats, ventes, fiches techniques et objectifs. Aucune IA externe n'est nécessaire, et rien n'est modifié sans vous."
        actions={
          scope.establishments.length > 1 ? (
            <form method="get" className="flex items-end gap-2">
              <div>
                <label htmlFor="r-e" className="mb-1 block text-xs text-muted">
                  Établissement
                </label>
                <Select id="r-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-meta">
                  <option value="all">Tous les établissements</option>
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
              </div>
              <SubmitOnChange />
              <button className={buttonClass("secondary", "sm") + " h-9"}>Afficher</button>
            </form>
          ) : undefined
        }
      />

      {r.items.length > 0 && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2">
          <Card data-reco-count>
            <p className="text-xs text-muted">Recommandations</p>
            <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em] text-fg">{r.items.length}</p>
            <p className="mt-1 text-xs text-muted">{pluriel(urgent, "importante")} ou urgente(s)</p>
          </Card>
          <Card data-reco-total>
            <p className="text-xs text-muted">Gains estimés sur 12 mois (achats et carte)</p>
            <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em] text-fg">
              {r.total ? (
                formatEUR(r.total)
              ) : (
                <span className="text-base font-medium tracking-normal text-muted">Donnée manquante</span>
              )}
            </p>
            <p className="mt-1 text-xs text-muted">
              Somme des impacts chiffrés, à volume constant. Estimation, pas un résultat comptable.
            </p>
          </Card>
        </div>
      )}

      {!r.items.length ? (
        <EmptyState title="Aucune recommandation pour l'instant">
          ALTAIR n&apos;a rien relevé dans les données disponibles. Plus vous importez de ventes et saisissez de
          factures, d&apos;offres fournisseurs, de fiches techniques et d&apos;objectifs, plus les recommandations sont
          précises.
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {DOMAINS.map((d) => {
            const list = r.items.filter((x) => x.domain === d);
            if (!list.length) return null;
            return (
              <Card key={d}>
                <CardTitle hint={`${pluriel(list.length, "recommandation")}`}>{RECO_DOMAIN_LABEL[d]}</CardTitle>
                <ul className="divide-y divide-border">
                  {list.map((x) => (
                    <li key={x.id} className="py-3" data-reco={x.id}>
                      <div className="flex flex-wrap items-start gap-2 sm:items-center">
                        <Lightbulb className="h-4 w-4 shrink-0 text-accent max-sm:mt-0.5" aria-hidden />
                        <p className="min-w-0 flex-1 text-sm font-medium max-sm:basis-[calc(100%-1.5rem)]">{x.title}</p>
                        <Badge
                          tone={x.severity === "urgent" ? "danger" : x.severity === "important" ? "warning" : "neutral"}
                        >
                          {RECO_SEVERITY_LABEL[x.severity]}
                        </Badge>
                        {x.impact && (
                          <Badge tone="success">
                            <FigureInline figure={x.impact} prefix="≈ " />
                          </Badge>
                        )}
                        {x.follow && (
                          <Link href={`/intelligence/actions/${x.follow.actionId}`} data-reco-follow>
                            <Badge tone="info">Action préparée, à valider</Badge>
                          </Link>
                        )}
                      </div>
                      <p className="mt-1 text-sm text-muted">{x.finding}</p>
                      <p className="mt-1 text-sm">
                        <span className="font-medium">Action proposée : </span>
                        {x.action}
                      </p>
                      <details className="mt-1 text-xs text-muted">
                        <summary className="cursor-pointer">Hypothèses et sources · {CONFIDENCE[x.confidence]}</summary>
                        <ul className="mt-1 list-disc pl-5">
                          {x.hypotheses.map((h) => (
                            <li key={h}>{h}</li>
                          ))}
                          {x.impact && <li>Calcul : {x.impact.formula}</li>}
                          <li>Sources : {x.sources.join(", ")}</li>
                        </ul>
                      </details>
                      <div className="mt-1 flex flex-wrap items-center gap-3">
                        <Link href={x.href} className="inline-flex items-center text-xs text-accent hover:underline">
                          Ouvrir l&apos;écran concerné
                          <ChevronRight className="h-3 w-3" aria-hidden />
                        </Link>
                        {canPrice && x.proposal?.kind === "price_change" && (
                          <ActionForm
                            action={preparePriceChangeAction}
                            hidden={{ key: x.proposal.matchKey }}
                            submit="Préparer le nouveau prix"
                            pending="Préparation…"
                            className="space-y-1"
                            buttonClass={buttonClass("secondary", "sm")}
                          />
                        )}
                        {canPrepare && !x.follow && negotiation(x.id) && (
                          <ActionForm
                            action={prepareNegotiationAction}
                            hidden={negotiation(x.id)!}
                            submit="Préparer l'e-mail au fournisseur"
                            pending="Préparation…"
                            className="space-y-1"
                            buttonClass={buttonClass("secondary", "sm")}
                          />
                        )}
                      </div>
                      {canDecide(x.id) && (
                        <details className="mt-2 text-xs" data-reco-ignore>
                          <summary className="cursor-pointer text-muted hover:text-fg">
                            Ignorer cette recommandation
                          </summary>
                          <ActionForm
                            action={dismissRecoAction}
                            hidden={{ reco: x.id, title: x.title }}
                            submit="Ignorer"
                            pending="Enregistrement…"
                            className="mt-2 flex flex-wrap items-end gap-2 space-y-0"
                            buttonClass={buttonClass("secondary", "sm")}
                          >
                            <div className="min-w-56 flex-1">
                              <label htmlFor={`ig-r-${x.id}`} className="mb-1 block text-xs text-muted">
                                Raison (visible par l&apos;équipe)
                              </label>
                              <Input
                                id={`ig-r-${x.id}`}
                                name="reason"
                                required
                                minLength={3}
                                maxLength={500}
                                placeholder="Ex. prix négocié en direct, plat de saison"
                                className="h-8 text-xs"
                              />
                            </div>
                            <div>
                              <label htmlFor={`ig-d-${x.id}`} className="mb-1 block text-xs text-muted">
                                Pendant
                              </label>
                              <Select id={`ig-d-${x.id}`} name="days" defaultValue="30" className="h-8 text-xs">
                                {DISMISS_DAYS.map((d) => (
                                  <option key={d} value={d}>
                                    {d} jours
                                  </option>
                                ))}
                              </Select>
                            </div>
                          </ActionForm>
                        </details>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
      )}

      {r.treated.length > 0 && (
        <Card className="mt-6" data-reco-treated>
          <CardTitle hint="Elles reviennent après 30 jours si les chiffres les justifient toujours">
            Traitées récemment
          </CardTitle>
          <ul className="divide-y divide-border">
            {r.treated.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden />
                <span className="min-w-0 flex-1">{x.title}</span>
                <Badge tone="success">
                  {AI_ACTION_STATUS_LABEL[x.follow.status]}
                  {x.follow.decidedAt ? ` le ${frDate(x.follow.decidedAt)}` : ""}
                </Badge>
                <Link
                  href={`/intelligence/actions/${x.follow.actionId}`}
                  className="text-xs text-accent hover:underline"
                >
                  Voir l&apos;action
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {r.ignored.length > 0 && (
        <Card className="mt-6" data-reco-ignored>
          <CardTitle hint="Elles reviennent à l'échéance si les chiffres les justifient toujours">Ignorées</CardTitle>
          <ul className="divide-y divide-border">
            {r.ignored.map((x) => (
              <li key={x.recoId} className="py-2 text-sm" data-reco-ignored-item={x.recoId}>
                <div className="flex flex-wrap items-center gap-2">
                  <EyeOff className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    {x.title}
                    {!x.reco && <span className="text-xs text-muted"> (plus justifiée par les chiffres actuels)</span>}
                  </span>
                  <Badge tone="neutral">Jusqu&apos;au {frDate(x.until)}</Badge>
                  {canDecide(x.recoId) && (
                    <ActionForm
                      action={restoreRecoAction}
                      hidden={{ reco: x.recoId }}
                      submit="Rétablir"
                      pending="…"
                      className="space-y-1"
                      buttonClass={buttonClass("ghost", "sm")}
                    />
                  )}
                </div>
                <p className="mt-1 text-xs text-muted">
                  Raison : {x.reason}
                  {x.by ? ` · ${x.by}` : ""} · le {frDate(x.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="mt-6 space-y-2 text-xs text-muted">
        <p>{RECO_DISCLAIMER}</p>
        {r.analysed.length > 0 && <p>Analysé : {r.analysed.join(", ")}.</p>}
        {r.unavailable.length > 0 && (
          <Alert tone="info" title="Analyses non disponibles">
            {r.unavailable.join(" · ")}
          </Alert>
        )}
      </div>
    </>
  );
}
