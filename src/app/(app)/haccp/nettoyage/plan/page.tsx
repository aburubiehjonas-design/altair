import { estTelephone } from "@/lib/web/telephone";
import { DitEnregistre } from "@/components/haccp/dit-enregistre";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { cleaningPlan } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { loadScope } from "../../../scope-data";
import { cleaningPresetAction } from "../../actions";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { Ajouter } from "./ajouter";
import { ModifierPoste, RenommerZone } from "./modifier";
import { Zone } from "./zones";

export const metadata: Metadata = { title: "Modifier le plan de nettoyage" };

export default async function CleaningPlanPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const all = est ? await cleaningPlan(s.ctx, est.id, { includeArchived: true }) : [];
  const showArchived = sp.archives === "1";
  const archivedCount = all.reduce(
    (n, z) => n + (z.zone.archivedAt ? 1 : z.tasks.filter((t) => t.archivedAt).length),
    0,
  );
  const plan = showArchived
    ? all
    : all.filter((z) => !z.zone.archivedAt).map((z) => ({ ...z, tasks: z.tasks.filter((t) => !t.archivedAt) }));
  const active = all.filter((z) => !z.zone.archivedAt);
  const editTask =
    typeof sp.poste === "string"
      ? // Poste d'une zone retirée : sa zone n'est plus proposée, l'enregistrer le déplaçait dans une autre (C12-170).
        active.flatMap((z) => z.tasks).find((t) => t.id === sp.poste && !t.archivedAt)
      : undefined;
  const editZone = typeof sp.zone === "string" ? active.find((z) => z.zone.id === sp.zone)?.zone : undefined;
  const base = est ? `/haccp/nettoyage/plan?e=${est.id}${showArchived ? "&archives=1" : ""}` : "/haccp/nettoyage/plan";
  // Modification, ou téléphone : le formulaire passe en tête.
  const enTete = Boolean(editTask || editZone) || (await estTelephone());
  // C01-050 : sur tablette, le plan vient avant le formulaire d'ajout ; en tête, le formulaire est aussi
  // écrit en premier : posé après puis remonté, il poussait le plan sous le doigt pendant le chargement (C11-121).
  const formulaires = est && (
    <div className={`space-y-6 xl:self-start ${enTete ? "xl:col-start-2 xl:row-start-1" : ""}`}>
      {editTask ? (
        <ModifierPoste editTask={editTask} active={active} base={base} est={est} />
      ) : editZone ? (
        <RenommerZone editZone={editZone} base={base} est={est} />
      ) : (
        <Ajouter active={active} est={est} />
      )}
    </div>
  );
  return (
    <>
      {sp.fait === "1" && <DitEnregistre texte="Plan de nettoyage modifié." />}
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Modifier le plan de nettoyage"
        actions={
          <>
            <EstablishmentPicker
              action="/haccp/nettoyage/plan"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
            {est && (
              <Link
                href={`/haccp/nettoyage?e=${est.id}`}
                className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 self-end"
              >
                Retour au nettoyage
              </Link>
            )}
          </>
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
          {enTete && formulaires}
          <div className="space-y-4">
            {!all.length && (
              <EmptyState title="Aucune zone">
                <div className="mt-3">
                  <ActionForm
                    action={cleaningPresetAction}
                    hidden={{ establishmentId: est.id }}
                    submit="Créer un plan type"
                  />
                </div>
              </EmptyState>
            )}
            {archivedCount > 0 && (
              <p className="text-right">
                <Link
                  href={`/haccp/nettoyage/plan?e=${est.id}${showArchived ? "" : "&archives=1"}`}
                  className="text-xs text-muted hover:text-fg"
                >
                  {showArchived ? "Masquer les retirés" : `Retirés (${archivedCount})`}
                </Link>
              </p>
            )}
            {plan.map(({ zone, tasks }) => (
              <Zone key={zone.id} zone={zone} tasks={tasks} active={active} base={base} />
            ))}
          </div>
          {!enTete && formulaires}
        </div>
      )}
    </>
  );
}
