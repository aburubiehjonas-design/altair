import { ChevronDown, Laptop, Smartphone, Tablet } from "lucide-react";
import { listDevices, type ConnectedDevice, type PastDevice } from "@/lib/services/account/connected-devices";
import { AdminDialog } from "@/app/(app)/plateforme/admin-dialog";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge } from "@/components/ui/primitives";
import { activityLabel } from "@/lib/platform/device-activity";
import { DisconnectOthersForm } from "../compte-formulaires";
import { disconnectDevicesAction, forgetDeviceAction } from "./actions";

const fmt = (d: Date, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", ...o }).format(d);
/** L'année seulement quand ce n'est pas celle en cours : un appareil peut dater de l'an dernier (C18-041). */
const dateTime = (d: Date) =>
  fmt(d, {
    day: "numeric",
    month: "long",
    ...(fmt(d, { year: "numeric" }) === fmt(new Date(), { year: "numeric" }) ? {} : { year: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
  });
const box = "divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface";
const row = "flex min-h-16 flex-wrap items-center gap-3 px-4 py-3";

function DeviceName({ label, line, muted }: { label: string; line: string; muted?: boolean }) {
  const Icon = /iPad/.test(label) ? Tablet : /iPhone|Android/.test(label) ? Smartphone : Laptop;
  return (
    <>
      <span
        aria-hidden
        className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${muted ? "bg-surface-2 text-muted" : "bg-accent/10 text-accent"}`}
      >
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-32 flex-1">
        <span className="block text-body font-medium text-fg">{label}</span>
        <span className="block text-meta text-muted">{line}</span>
      </span>
    </>
  );
}

function Details({ d }: { d: ConnectedDevice }) {
  const rows: [string, string][] = [
    ["Connecté le", dateTime(d.connectedAt)],
    ["Dernière activité", activityLabel(d.lastSeenAt)],
    ["Adresse IP à la connexion", d.ip ?? "Inconnue"],
    ...(d.assisting.length ? ([["Assistance en cours", d.assisting.join(", ")]] as [string, string][]) : []),
    ["Se ferme seul", `le ${dateTime(d.endsAt)}`],
  ];
  return (
    <>
      <dl className="mb-4 divide-y divide-border">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 py-2.5">
            <dt className="text-muted">{k}</dt>
            <dd className="text-right font-medium text-fg">{v}</dd>
          </div>
        ))}
      </dl>
      <ActionForm
        action={disconnectDevicesAction}
        hidden={{ ref: d.ref }}
        submit="Déconnecter cet appareil"
        pending="Déconnexion…"
        buttonClass="h-11 w-full rounded-btn bg-danger text-sm font-semibold text-white"
      />
      <p className="mt-3 text-center text-xs text-muted">
        Ce n&apos;était pas vous ? Changez aussi votre mot de passe.
      </p>
    </>
  );
}

/** Au-delà, les appareils les plus anciens se déplient : la page faisait quatre écrans de téléphone (C18-070). */
const PASSES_MONTRES = 5;

function PastRows({ devices }: { devices: PastDevice[] }) {
  return devices.map((d) => (
    <li key={d.id} className={row} data-past-device>
      <DeviceName label={d.label} line={`Dernière connexion le ${dateTime(d.lastSeenAt)}`} muted />
      <ActionForm
        action={forgetDeviceAction}
        hidden={{ id: d.id }}
        submit="Oublier"
        quoi={`${d.label}, ${dateTime(d.lastSeenAt)}`}
        className="space-y-0"
        pending="…"
        buttonClass="min-h-11 px-1 text-meta font-medium text-muted hover:text-fg"
      />
    </li>
  ));
}

/**
 * Liste des appareils d'un compte, commune à Mon compte (/profil/appareils) et au compte d'un salarié
 * (/mon-planning/compte/appareils). Réservée à l'administrateur ALTAIR de la v0.796 à l'audit 360° du 23/12/2026.
 */
export async function DeviceList({
  session: s,
}: {
  session: { user: { id: string; platformAdmin: boolean }; sessionId: string; assistance: unknown };
}) {
  if (s.assistance)
    return <Alert tone="info" title="Les appareils du client ne sont pas montrés pendant une assistance ALTAIR." />;
  const { connected, past } = await listDevices(s.user.id, s.sessionId);
  // Un seul de trop : autant le montrer que d'ajouter une ligne pour le déplier.
  const montres = past.length === PASSES_MONTRES + 1 ? past.length : PASSES_MONTRES;
  const recents = past.slice(0, montres),
    anciens = past.slice(montres);
  const others = connected.filter((d) => !d.current);
  // Téléphone perdu : le bouton passe avant une longue liste, sinon il se cache plusieurs écrans plus bas (C18-056).
  const longue = others.length > 4;
  const toutDeconnecter = (
    <div className={longue ? "mb-4" : undefined}>
      <DisconnectOthersForm
        confirm={
          s.user.platformAdmin
            ? "Déconnecter tous les autres appareils ? Il faudra y retaper le mot de passe et le code à 6 chiffres."
            : "Déconnecter tous les autres appareils ? Il faudra y retaper votre mot de passe."
        }
      />
      <p className="mt-2 px-1 text-xs text-muted">
        Téléphone perdu ? Ce bouton y coupe aussi les notifications. Changez ensuite votre mot de passe.
      </p>
    </div>
  );
  return (
    <div className="w-full max-w-2xl space-y-6" data-connected-devices>
      <section>
        <h2 className="mb-2 px-1 text-lead font-semibold text-fg">Connectés maintenant</h2>
        {longue && toutDeconnecter}
        <ul className={box}>
          {connected.map((d) => (
            <li key={d.ref}>
              {d.current ? (
                <div className={row} data-current-device>
                  <DeviceName label={d.label} line="Cet appareil" />
                  <Badge tone="success">Actif</Badge>
                </div>
              ) : (
                <AdminDialog
                  id={`appareil-${d.ref.slice(0, 8)}`}
                  title={d.label}
                  triggerClass={`${row} w-full text-left hover:bg-surface-2/70`}
                  trigger={
                    <>
                      <DeviceName
                        label={d.label}
                        line={
                          d.assisting.length
                            ? `${activityLabel(d.lastSeenAt)} · assistance ${d.assisting.join(", ")}`
                            : activityLabel(d.lastSeenAt)
                        }
                      />
                      <span className="text-meta font-medium text-accent">Voir</span>
                    </>
                  }
                >
                  <Details d={d} />
                </AdminDialog>
              )}
            </li>
          ))}
        </ul>
        {others.length === 0 ? (
          <p className="mt-2 px-1 text-xs text-muted">Aucun autre appareil connecté.</p>
        ) : (
          !longue && toutDeconnecter
        )}
      </section>
      {past.length > 0 && (
        <section>
          <h2 className="mb-2 px-1 text-lead font-semibold text-fg">Déjà utilisés, déconnectés</h2>
          <ul className={box}>
            <PastRows devices={recents} />
          </ul>
          {anciens.length > 0 && (
            <details className="group mt-3" data-older-devices>
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center gap-1 text-sm font-semibold text-accent [&::-webkit-details-marker]:hidden">
                {anciens.length > 1 ? `Voir les ${anciens.length} plus anciens` : "Voir le plus ancien"}
                <ChevronDown aria-hidden className="h-4 w-4 transition-transform group-open:rotate-180" />
              </summary>
              <ul className={`${box} mt-1`}>
                <PastRows devices={anciens} />
              </ul>
            </details>
          )}
          <p className="mt-2 px-1 text-xs text-muted">
            Un appareil oublié déclenche une alerte s&apos;il se reconnecte.
          </p>
        </section>
      )}
    </div>
  );
}
