import type { Metadata } from "next";
import { Fragment } from "react";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { getHaccpDaySettings } from "@/lib/services/haccp/haccp-now";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { SettingsPage } from "@/components/ui/settings-list";
import { loadScope } from "../../scope-data";
import { JoursEtFermetures } from "../../haccp/heures/jours";

export const metadata: Metadata = { title: "Jours de fermeture" };

/**
 * Jours de fermeture sans le module HACCP (C07-293) : le planning, les achats et la finance les suivaient, mais aucun écran ne
 * permettait de les saisir. Avec HACCP, une seule page les règle : HACCP › Heures et jours.
 */
export default async function JoursPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const vue = viewOf(s.org);
  if (!pathHidden("/haccp/heures", vue)) redirect(est ? `/haccp/heures?e=${est.id}` : "/haccp/heures");
  return (
    <SettingsPage>
      <PageHeader
        eyebrow="Réglages"
        title="Jours de fermeture"
        description="Jours de repos et congés, suivis par vos modules."
        actions={
          <EstablishmentPicker
            action="/administration/jours"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {est ? (
        <Fragment key={est.id}>
          <div className="space-y-5">
            <JoursEtFermetures establishmentId={est.id} settings={await getHaccpDaySettings(s.ctx, est.id)} vue={vue} />
          </div>
        </Fragment>
      ) : (
        <EmptyState title="Aucun restaurant">Créez d&apos;abord votre restaurant dans Mes restaurants.</EmptyState>
      )}
    </SettingsPage>
  );
}
