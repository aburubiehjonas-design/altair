import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { DUERP_DISCLAIMER, hazardLabel } from "@/lib/compliance/duerp";
import { duerpReview, getDuerp } from "@/lib/services/compliance/compliance-duerp";
import { duerpSources } from "@/lib/services/compliance/compliance-duerp-modele";
import { removedFromDuerp } from "@/lib/services/compliance/compliance-duerp-saisie";
import { orphanActions } from "@/lib/services/administratif/administratif-partis";
import { todayParis } from "@/lib/web/scope";
import { db } from "@/lib/db/pool";
import { ShieldAlert } from "lucide-react";
import { EmptyState } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EvaluateCard } from "./evaluate-card";
import { RhShell, pickEstablishment } from "../rh-shell";
import { ActionsCard, RemovedCard } from "./actions-de-prevention";
import { Demarrer } from "./demarrer";
import { Nombres, StateCard } from "./etat-du-document";
import { AjouterUnite, Unites } from "./unites";
import { Versions } from "./versions";

export const metadata: Metadata = { title: "DUERP" };

/** DUERP (§15.4) : brouillon modifiable par unité de travail, versions publiées figées. Modèle à valider par un professionnel. */
export default async function DuerpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const manage = hasPermission(s.ctx, "compliance.manage");
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est)
    return (
      <EmptyState title="Aucun établissement">
        Créez d&apos;abord un restaurant dans Réglages › Mes restaurants.
      </EmptyState>
    );
  const [d, removed] = await Promise.all([getDuerp(s.ctx, est.id), manage ? removedFromDuerp(s.ctx, est.id) : null]);
  const review = await duerpReview(s.ctx, d);
  const orphans = manage ? await orphanActions(s.ctx.organizationId, est.id, todayParis(), db) : [];
  const gone = new Map(orphans.map((o) => [o.id, o.owner]));
  const sources =
    manage && !d.units.length
      ? await duerpSources(
          s.ctx,
          scope.establishments.filter((e) => e.id !== est.id),
        )
      : [];
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="duerp"
      title="Document unique (DUERP)"
      description="Évaluation des risques professionnels par unité de travail, avec l'historique des versions publiées."
    >
      <p className="mb-4 flex items-start gap-2 text-sm text-muted" data-duerp-disclaimer>
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
        {DUERP_DISCLAIMER}
      </p>
      {d.units.length > 0 && <StateCard d={d} review={review} manage={manage} />}
      {d.units.length > 0 && <Nombres d={d} />}

      {manage && d.counts.toEvaluate > 0 && (
        <EvaluateCard
          key={d.establishment.id}
          risks={d.units.flatMap((u) =>
            u.risks
              .filter((r) => r.priority === "a_evaluer")
              .map((r) => ({
                id: r.id,
                unitId: u.id,
                unit: u.name,
                hazard: r.hazard,
                hazardLabel: hazardLabel(r.hazard),
                situation: r.situation,
                existingMeasures: r.existingMeasures ?? "",
                gravity: r.gravity,
                probability: r.probability,
                plannedAction: r.plannedAction ?? "",
                actionOwner: r.actionOwner ?? "",
                actionDue: r.actionDue ?? "",
                actionStatus: r.actionStatus ?? "",
              })),
          )}
        />
      )}

      <ActionsCard d={d} manage={manage} gone={gone} />

      {!d.units.length && <Demarrer d={d} manage={manage} sources={sources} />}

      {/* Sur grand écran, les unités de travail deux par deux : la page est moitié moins longue (C02-208). */}
      {d.units.length > 0 && <Unites d={d} manage={manage} />}

      {manage && <AjouterUnite d={d} />}

      {removed && <RemovedCard removed={removed} />}

      <Versions d={d} changes={review.changes} manage={manage} />
    </RhShell>
  );
}
