import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { PHOTO_MODES, PHOTO_MODE_LABEL, getPhotoMode } from "@/lib/services/team/clock-preuves";
import { getQrEnabled } from "@/lib/services/team/clock-qr";
import { getAutoReport } from "@/lib/services/team/report-pointages";
import { hasPermission } from "@/lib/auth/permissions";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { setAutoReportAction, setPhotoModeAction, setQrAction } from "../actions";

export const metadata: Metadata = { title: "Réglages de la borne" };

/**
 * Réglages de la borne (v0.431, audit R-03) : photo et QR code. Remplace « Codes PIN » : la borne et la tablette HACCP
 * s'ouvrent sans code depuis le 01/12 et le 05/12 (demandes du porteur). Les codes déjà enregistrés restent en base, inutilisés.
 */
export default async function KioskSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("clock.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const qrOn = est ? await getQrEnabled(s.ctx, est.id) : false;
  const photoMode = est ? await getPhotoMode(s.ctx, est.id) : "hasard";
  const report = est ? await getAutoReport(s.ctx, est.id) : null;
  const canReport = hasPermission(s.ctx, "team.manage");
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Réglages de la borne"
        description="La borne s'ouvre sans code : chacun touche sa carte et signe."
        actions={
          <EstablishmentPicker
            action="/pointeuse/reglages"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="max-w-3xl space-y-4">
          {report && (canReport || report.enabled) && (
            <Card data-auto-report>
              <p className="text-body font-semibold text-fg">Heures pointées au planning chaque matin</p>
              <p className="mt-1 text-sm text-muted">
                À partir de 6 h, les shifts de la veille sont validés avec les heures pointées, pour la paie. Une
                journée incomplète ou un pointage à valider restent à faire à la main.
              </p>
              {report.stopped ? (
                <div className="mt-3">
                  <Alert tone="warning" title="Le report est arrêté">
                    {report.byName ? `${report.byName}, qui l'avait activé,` : "La personne qui l'avait activé"}{" "}
                    n&apos;a plus les droits de gérer le planning.{" "}
                    {canReport
                      ? "Reprenez-le à votre nom : les journées manquantes seront reportées."
                      : "Demandez à une personne qui gère le planning de le reprendre."}
                  </Alert>
                </div>
              ) : (
                report.byName && <p className="mt-1 text-sm text-muted">Activé par {report.byName}.</p>
              )}
              {report.stopped && (
                <div className="mt-3 flex flex-wrap gap-3">
                  {canReport && (
                    <ActionForm
                      action={setAutoReportAction}
                      hidden={{ establishmentId: est.id, enabled: "1" }}
                      submit="Reprendre à mon nom"
                    />
                  )}
                  <ActionForm
                    action={setAutoReportAction}
                    hidden={{ establishmentId: est.id }}
                    submit="Couper le report"
                    buttonClass="inline-flex min-h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 pointer-coarse:min-h-12"
                  />
                </div>
              )}
              {!report.stopped && (canReport || report.enabled) && (
                <ActionForm
                  action={setAutoReportAction}
                  hidden={{ establishmentId: est.id }}
                  submit="Enregistrer"
                  className="mt-3 flex flex-wrap items-center gap-3 space-y-0"
                >
                  <label className="flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="enabled"
                      value="1"
                      defaultChecked={report.enabled}
                      className="h-5 w-5"
                    />
                    Reporter les heures pointées automatiquement
                  </label>
                </ActionForm>
              )}
            </Card>
          )}
          <Card data-photo-mode>
            <p className="text-body font-semibold text-fg">Photo à la borne</p>
            <p className="mt-1 text-sm text-muted">
              La signature est toujours demandée. La CNIL juge excessive une photo à chaque pointage : « Au hasard »
              (environ 1 fois sur 5) est conseillé.
            </p>
            <ActionForm
              action={setPhotoModeAction}
              hidden={{ establishmentId: est.id }}
              submit="Enregistrer"
              className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 space-y-0 max-sm:[&>label]:w-full"
            >
              {PHOTO_MODES.map((m) => (
                <label key={m} className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="photoMode"
                    value={m}
                    data-choix={m}
                    defaultChecked={photoMode === m}
                    className="h-5 w-5"
                  />
                  {PHOTO_MODE_LABEL[m]}
                  {m === "hasard" ? " (conseillé)" : ""}
                </label>
              ))}
              {/* Demandé seulement pour « À chaque pointage » : ailleurs, le motif écrit était ignoré sans le dire (C07-131). */}
              <label
                className="mb-2 mt-1 hidden w-full text-sm [form:has([data-choix=toujours]:checked)_&]:block"
                data-photo-motif
              >
                <span className="text-muted">Motif, obligatoire (gardé au journal)</span>
                <input
                  name="photoReason"
                  maxLength={300}
                  placeholder="Ex. fraude au pointage constatée le…"
                  className="mt-1 block h-11 w-full rounded-btn border border-border bg-surface px-3"
                />
              </label>
            </ActionForm>
          </Card>
          <Card data-clock-qr>
            <p className="text-body font-semibold text-fg">Pointage par QR code</p>
            <p className="mt-1 text-sm text-muted">
              La borne affiche aussi un QR code qui change toutes les 30 secondes. Le salarié le scanne avec son
              téléphone, connecté à son espace ALTAIR. Une photo du code ne marche plus après 2 minutes.
            </p>
            <ActionForm
              action={setQrAction}
              hidden={{ establishmentId: est.id }}
              submit="Enregistrer"
              className="mt-3 flex flex-wrap items-center gap-3 space-y-0"
            >
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" name="enabled" value="1" defaultChecked={qrOn} className="h-5 w-5" />
                Proposer le pointage par QR code sur la borne
              </label>
            </ActionForm>
          </Card>
        </div>
      )}
    </>
  );
}
