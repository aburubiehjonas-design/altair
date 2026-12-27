import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { PHOTO_MODES, PHOTO_MODE_LABEL, getPhotoMode } from "@/lib/services/team/clock-preuves";
import { getQrEnabled } from "@/lib/services/team/clock-qr";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { setPhotoModeAction, setQrAction } from "../actions";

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
                  <input type="radio" name="photoMode" value={m} defaultChecked={photoMode === m} className="h-5 w-5" />
                  {PHOTO_MODE_LABEL[m]}
                  {m === "hasard" ? " (conseillé)" : ""}
                </label>
              ))}
              {/* Demandé seulement pour « À chaque pointage » : ailleurs, le motif écrit était ignoré sans le dire (C07-131). */}
              <label
                className="mb-2 mt-1 hidden w-full text-sm [form:has([value=toujours]:checked)_&]:block"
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
