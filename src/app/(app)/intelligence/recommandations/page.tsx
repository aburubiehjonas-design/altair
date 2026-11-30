import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Lightbulb } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { listRecommendations } from "@/lib/services/recommendations";
import { RECO_DISCLAIMER, RECO_DOMAIN_LABEL, RECO_SEVERITY_LABEL, type RecoDomain } from "@/lib/intelligence/rules";
import { formatEUR } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { FigureInline } from "@/components/finance/figure";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { hasPermission } from "@/lib/auth/permissions";
import { ActionForm } from "@/components/ui/action-form";
import { loadScope } from "../../scope-data";
import { prepareNegotiationAction, preparePriceChangeAction } from "../actions";
import { canDecideKind } from "@/lib/services/ai-actions";

export const metadata: Metadata = { title: "Recommandations" };

const DOMAINS: RecoDomain[] = ["achats", "carte", "ventes", "budget"];
const CONFIDENCE = { haute: "Confiance haute", moyenne: "Confiance moyenne", faible: "Confiance faible" } as const;

export default async function RecommendationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("ai.use");
  const scope = await loadScope(s.ctx, await searchParams);
  const r = await listRecommendations(s.ctx, scope.establishmentIds, todayParis());
  const canPrepare = hasPermission(s.ctx.role, "purchases.manage");
  const canPrice = canDecideKind(s.ctx, "price_change");
  /** Recommandation d'achat → e-mail de négociation (hausse ou offre), d'après son identifiant « achats.<type>.<produit> ». */
  const negotiation = (id: string) => { const m = /^achats\.(hausse|offre)\.([0-9a-f-]{36})$/.exec(id); return m ? { reason: m[1]!, item: m[2]! } : null; };
  const urgent = r.items.filter((x) => x.severity !== "conseil").length;
  return (
    <>
      <PageHeader eyebrow="ALTAIR Intelligence" title="Recommandations"
        description="Ce qu'ALTAIR propose d'améliorer, calculé à partir de vos achats, ventes, fiches techniques et objectifs. Aucune IA externe n'est nécessaire, et rien n'est modifié sans vous."
        actions={scope.establishments.length > 1 ? (
          <form method="get" className="flex items-end gap-2">
            <div><label htmlFor="r-e" className="mb-1 block text-[11px] text-muted">Établissement</label>
              <Select id="r-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-[13px]"><option value="all">Tous les établissements</option>{scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>
            <button className={buttonClass("secondary", "sm") + " h-9"}>Afficher</button>
          </form>) : undefined} />

      {r.items.length > 0 && (
        <div className="mb-6 grid gap-3 sm:grid-cols-2">
          <Card data-reco-count>
            <p className="text-xs text-muted">Recommandations</p>
            <p className="num mt-1 text-2xl font-semibold">{r.items.length}</p>
            <p className="mt-1 text-xs text-muted">{urgent} importante(s) ou urgente(s)</p>
          </Card>
          <Card data-reco-total>
            <p className="text-xs text-muted">Gains estimés sur 12 mois (achats et carte)</p>
            <p className="num mt-1 text-2xl font-semibold">{r.total ? formatEUR(r.total) : <span className="text-base text-muted">Donnée manquante</span>}</p>
            <p className="mt-1 text-xs text-muted">Somme des impacts chiffrés, à volume constant. Estimation, pas un résultat comptable.</p>
          </Card>
        </div>
      )}

      {!r.items.length ? (
        <EmptyState title="Aucune recommandation pour l'instant">
          ALTAIR n&apos;a rien relevé dans les données disponibles. Plus vous importez de ventes et saisissez de factures, d&apos;offres fournisseurs, de fiches techniques et d&apos;objectifs, plus les recommandations sont précises.
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {DOMAINS.map((d) => {
            const list = r.items.filter((x) => x.domain === d);
            if (!list.length) return null;
            return (
              <Card key={d}>
                <CardTitle hint={`${list.length} recommandation(s)`}>{RECO_DOMAIN_LABEL[d]}</CardTitle>
                <ul className="divide-y divide-border">
                  {list.map((x) => (
                    <li key={x.id} className="py-3" data-reco={x.id}>
                      <div className="flex flex-wrap items-center gap-2">
                        <Lightbulb className="h-4 w-4 shrink-0 text-accent" aria-hidden />
                        <p className="min-w-0 flex-1 text-sm font-medium">{x.title}</p>
                        <Badge tone={x.severity === "urgent" ? "danger" : x.severity === "important" ? "warning" : "neutral"}>{RECO_SEVERITY_LABEL[x.severity]}</Badge>
                        {x.impact && <Badge tone="success"><FigureInline figure={x.impact} prefix="≈ " /></Badge>}
                      </div>
                      <p className="mt-1 text-sm text-muted">{x.finding}</p>
                      <p className="mt-1 text-sm"><span className="font-medium">Action proposée : </span>{x.action}</p>
                      <details className="mt-1 text-xs text-muted">
                        <summary className="cursor-pointer">Hypothèses et sources · {CONFIDENCE[x.confidence]}</summary>
                        <ul className="mt-1 list-disc pl-5">
                          {x.hypotheses.map((h) => <li key={h}>{h}</li>)}
                          {x.impact && <li>Calcul : {x.impact.formula}</li>}
                          <li>Sources : {x.sources.join(", ")}</li>
                        </ul>
                      </details>
                      <div className="mt-1 flex flex-wrap items-center gap-3">
                        <Link href={x.href} className="inline-flex items-center text-xs text-accent hover:underline">Ouvrir l&apos;écran concerné<ChevronRight className="h-3 w-3" aria-hidden /></Link>
                        {canPrice && x.proposal?.kind === "price_change" && (
                          <ActionForm action={preparePriceChangeAction} hidden={{ key: x.proposal.matchKey }} submit="Préparer le nouveau prix" pending="Préparation…" className="space-y-1" buttonClass={buttonClass("secondary", "sm")} />
                        )}
                        {canPrepare && negotiation(x.id) && (
                          <ActionForm action={prepareNegotiationAction} hidden={negotiation(x.id)!} submit="Préparer l'e-mail au fournisseur" pending="Préparation…" className="space-y-1" buttonClass={buttonClass("secondary", "sm")} />
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
      )}

      <div className="mt-6 space-y-2 text-xs text-muted">
        <p>{RECO_DISCLAIMER}</p>
        {r.analysed.length > 0 && <p>Analysé : {r.analysed.join(", ")}.</p>}
        {r.unavailable.length > 0 && <Alert tone="info" title="Analyses non disponibles">{r.unavailable.join(" · ")}</Alert>}
      </div>
    </>
  );
}
