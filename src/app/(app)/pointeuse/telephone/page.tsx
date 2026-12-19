import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { getPhoneSettings, AUTO_APPLY_HOUR } from "@/lib/services/team/clock";
import { GEOFENCE_DEFAULT_RADIUS_M, GEOFENCE_MAX_RADIUS_M, GEOFENCE_MIN_RADIUS_M } from "@/lib/team/geofence";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, Input, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { setPhoneSettingsAction } from "../actions";
import { UseHere } from "./here";

export const metadata: Metadata = { title: "Pointage par téléphone" };

export default async function PhoneClockSettings({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("clock.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const st = est ? await getPhoneSettings(s.ctx, est.id) : null;
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Pointage par téléphone"
        description="Chaque salarié pointe depuis son téléphone, connecté à son espace ALTAIR (application installée sur l'écran d'accueil ou navigateur). La borne reste disponible."
        actions={
          <EstablishmentPicker
            action="/pointeuse/telephone"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est || !st ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <ActionForm
          action={setPhoneSettingsAction}
          hidden={{ establishmentId: est.id }}
          submit="Enregistrer"
          className="max-w-2xl space-y-4"
        >
          <Card data-phone-settings>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                type="checkbox"
                name="phoneEnabled"
                value="1"
                defaultChecked={st.phoneEnabled}
                className="mt-0.5 h-5 w-5 shrink-0"
              />
              Autoriser le pointage depuis le téléphone du salarié
            </label>
            <p className="mt-1 pl-7 text-xs text-muted">
              Le compte du salarié doit être relié à sa fiche (Équipe › fiche › Accès salarié). Chaque pointage est
              marqué « Téléphone » dans la pointeuse.
            </p>
          </Card>
          <Card>
            <p className="text-body font-semibold text-fg">Zone de pointage (facultative)</p>
            <p className="mt-1 text-sm text-muted">
              Avec une zone, le téléphone doit se trouver dans le cercle autour de l&apos;établissement : sinon le
              pointage est refusé et la tentative est tracée. Sans zone, le salarié peut pointer d&apos;où il veut.
              ALTAIR ne garde jamais la position du salarié, seulement sa distance à l&apos;établissement.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <label className="text-sm">
                Latitude
                <Input
                  id="geo-lat"
                  name="lat"
                  inputMode="decimal"
                  defaultValue={st.zone?.lat.toFixed(6) ?? ""}
                  placeholder="48.856600"
                  className="mt-1"
                />
              </label>
              <label className="text-sm">
                Longitude
                <Input
                  id="geo-lng"
                  name="lng"
                  inputMode="decimal"
                  defaultValue={st.zone?.lng.toFixed(6) ?? ""}
                  placeholder="2.352200"
                  className="mt-1"
                />
              </label>
              <label className="text-sm">
                Rayon (mètres)
                <Input
                  name="radiusM"
                  type="number"
                  min={GEOFENCE_MIN_RADIUS_M}
                  max={GEOFENCE_MAX_RADIUS_M}
                  step={10}
                  defaultValue={st.zone?.radiusM ?? GEOFENCE_DEFAULT_RADIUS_M}
                  className="mt-1"
                />
              </label>
            </div>
            <div className="mt-3">
              <UseHere />
            </div>
            <p className="mt-2 text-xs text-muted">
              Le plus simple : depuis l&apos;établissement, appuyez sur « Utiliser la position de cet appareil », puis
              Enregistrer. Videz la latitude et la longitude pour retirer la zone. {GEOFENCE_DEFAULT_RADIUS_M} m
              conviennent à la plupart des restaurants (le GPS d&apos;un téléphone se trompe souvent de 20 à 50 m en
              ville).
            </p>
          </Card>
          <Card>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                type="checkbox"
                name="autoApply"
                value="1"
                defaultChecked={st.autoApply}
                className="mt-0.5 h-5 w-5 shrink-0"
              />
              Reporter automatiquement les heures pointées dans le planning
            </label>
            <p className="mt-1 pl-7 text-xs text-muted">
              Chaque matin à partir de {AUTO_APPLY_HOUR} h, les shifts de la veille sont validés avec les heures
              réellement pointées : elles alimentent alors le planning, les compteurs et la masse salariale réelle.
              Seules les journées complètes et sans anomalie sont reportées ; les autres restent à valider à la main
              dans la pointeuse.
              {st.autoApply && st.autoApplyByName
                ? ` Activé par ${st.autoApplyByName} : le report se fait avec ses droits.`
                : " Le report se fera avec vos droits."}
            </p>
          </Card>
        </ActionForm>
      )}
    </>
  );
}
