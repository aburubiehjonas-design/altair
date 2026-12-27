/** Compteurs de congés : réglages du calcul. */
import { getLeaveSettings } from "@/lib/services/team/leave";
import { LEAVE_UNITS } from "@/lib/team/leave";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle } from "@/components/ui/primitives";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { saveLeaveSettingsAction } from "./actions";

export function ReglagesConges({
  settingsEst,
  settings,
}: {
  settingsEst: { id: string; name: string } | undefined;
  settings: Awaited<ReturnType<typeof getLeaveSettings>> | null;
}) {
  return (
    <Card className="mt-6 max-w-2xl">
      <CardTitle hint={settingsEst ? settingsEst.name : undefined}>Réglages du calcul</CardTitle>
      {!settingsEst || !settings ? (
        <p className="text-sm text-muted">Choisissez un établissement dans le filtre pour régler son calcul.</p>
      ) : (
        <ActionForm
          action={saveLeaveSettingsAction}
          hidden={{
            establishmentId: settingsEst.id,
            [CHAMPS_LUS]: champsLus({
              cpUnit: settings.cpUnit,
              overtimeAsRest: settings.overtimeAsRest ? "on" : "",
            }),
          }}
          submit="Enregistrer"
        >
          <fieldset className="space-y-1 text-sm">
            <legend className="mb-1 text-meta font-medium">Décompte des congés</legend>
            {LEAVE_UNITS.map((u) => (
              <label key={u.code} className="flex items-center gap-2">
                <input type="radio" name="cpUnit" value={u.code} defaultChecked={settings.cpUnit === u.code} />{" "}
                {u.label} <span className="text-xs text-muted">({u.hint})</span>
              </label>
            ))}
          </fieldset>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="overtimeAsRest" defaultChecked={settings.overtimeAsRest} className="mt-1" />
            <span>
              Heures supplémentaires converties en repos compensateur (au lieu d&apos;être payées) : chaque semaine
              terminée crédite les heures au-delà du contrat (au moins 35 h), majorées (+10 %, +20 %, +50 %),
              d&apos;après les shifts validés ou la pointeuse. Ces heures ne sont plus dans les colonnes payées de la
              fin de mois. Un jour « Repos compensateur » au planning retire 1/5 des heures hebdomadaires du contrat. Le
              réglage vaut à partir du mois en cours : les mois passés gardent le leur.
            </span>
          </label>
          <p className="text-xs text-muted">
            À valider avec votre expert-comptable ou cabinet de paie (accord d&apos;entreprise ou décision de
            l&apos;employeur).
          </p>
        </ActionForm>
      )}
    </Card>
  );
}
