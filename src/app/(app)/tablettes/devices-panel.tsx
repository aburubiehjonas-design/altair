import { Tablet } from "lucide-react";
import type { AccessContext } from "@/lib/auth/permissions";
import { listTablets, type TabletMode } from "@/lib/services/account/tablets";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { PairingForm } from "./pairing-form";
import { addDeviceAction, renewDeviceAction, resumeDeviceAction, revokeDeviceAction } from "./device-actions";

const when = (d: Date | null) =>
  d
    ? d.toLocaleString("fr-FR", {
        timeZone: "Europe/Paris",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "jamais";
/** En ligne : l'appareil a ouvert une page dans les 10 dernières minutes. */
const online = (d: Date | null, now: Date) => !!d && now.getTime() - d.getTime() < 10 * 60_000;

/**
 * Tablettes et téléphones d'un module (v0.193 pour l'HACCP, une page par module depuis la v0.202) : ajouter un appareil
 * (code et QR code), lui donner un nouveau code, le retirer. Appairé une fois, il s'ouvre directement sur son module.
 */
export async function DevicesPanel({
  ctx,
  mode,
  establishmentId,
  placeholder,
}: {
  ctx: AccessContext;
  mode: TabletMode;
  establishmentId: string;
  placeholder: string;
}) {
  const now = new Date();
  const devices = (await listTablets(ctx, now)).filter((t) => t.mode === mode && t.establishmentId === establishmentId);
  const btn =
    "h-10 rounded-btn border border-border bg-surface px-3 text-xs font-semibold shadow-xs disabled:opacity-50";
  return (
    <>
      <div className="lg:max-w-2xl">
        <Card>
          <CardTitle>Ajouter un appareil</CardTitle>
          <PairingForm action={addDeviceAction} hidden={{ establishmentId, mode }} submit="Créer le code">
            <label className="block text-meta font-medium text-fg">
              Nom
              <input
                name="name"
                required
                maxLength={60}
                placeholder={placeholder}
                className="mt-1.5 h-10 w-full rounded-btn border border-border bg-field px-3 text-sm font-normal text-fg shadow-xs placeholder:text-muted"
              />
            </label>
          </PairingForm>
        </Card>
      </div>

      <Card className="mt-6">
        <CardTitle>Appareils ({devices.length})</CardTitle>
        {!devices.length ? (
          <p className="text-sm text-muted">Aucun appareil.</p>
        ) : (
          <ul className="divide-y divide-border">
            {devices.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 py-3" data-device={mode}>
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Tablet className="h-5 w-5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1 max-sm:basis-48">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="min-w-0 break-words">{t.name}</span>
                    {t.stopped ? (
                      <Badge tone="danger">Arrêté</Badge>
                    ) : t.paired ? (
                      online(t.lastSeenAt, now) ? (
                        <Badge tone="success">En ligne</Badge>
                      ) : (
                        <Badge tone="neutral">Relié</Badge>
                      )
                    ) : t.waitingCode ? (
                      <Badge tone="warning">Code en attente</Badge>
                    ) : (
                      <Badge tone="danger">Code expiré</Badge>
                    )}
                  </p>
                  {t.paired && <p className="text-xs text-muted">Vu le {when(t.lastSeenAt)}</p>}
                  {t.stopped && (
                    <p className="text-xs text-danger" data-device-stopped>
                      {t.createdByName} l&apos;avait ajouté et n&apos;a plus ce droit.
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-start gap-2 max-sm:w-full max-sm:pl-13">
                  {t.stopped && (
                    <ActionForm
                      action={resumeDeviceAction}
                      hidden={{ id: t.id, mode }}
                      submit="Remettre en service"
                      confirm={`Remettre « ${t.name} » en service à votre nom ? À faire seulement si l'appareil est toujours au restaurant.`}
                      className="space-y-0"
                      buttonClass={`${btn} text-fg hover:border-border-strong hover:bg-surface-2`}
                    />
                  )}
                  <PairingForm
                    action={renewDeviceAction}
                    hidden={{ id: t.id, mode }}
                    submit="Nouveau code"
                    className="space-y-0"
                    buttonClass={`${btn} text-fg hover:border-border-strong hover:bg-surface-2`}
                  />
                  <ActionForm
                    action={revokeDeviceAction}
                    hidden={{ id: t.id, mode }}
                    submit="Retirer"
                    confirm={`Retirer « ${t.name} » ? L'appareil est déconnecté aussitôt. Ce qui y a été saisi est gardé. Pour le relier de nouveau, il faudra l'ajouter comme un nouvel appareil.`}
                    className="space-y-0"
                    buttonClass={`${btn} text-muted hover:border-danger hover:text-danger`}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
