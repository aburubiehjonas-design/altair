import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Laptop, Smartphone, Tablet } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { listAdminDevices, type ConnectedDevice } from "@/lib/services/platform/admin-devices";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { AdminDialog } from "@/app/(app)/plateforme/admin-dialog";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, PageHeader } from "@/components/ui/primitives";
import { activityLabel } from "@/lib/platform/device-activity";
import { disconnectDevicesAction, forgetDeviceAction } from "./actions";

export const metadata: Metadata = { title: "Appareils connectés" };
export const dynamic = "force-dynamic";

const fmt = (d: Date, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", ...o }).format(d);
const dateTime = (d: Date) => fmt(d, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const box = "divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface";
const row = "flex min-h-[64px] items-center gap-3 px-4 py-3";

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
      <span className="min-w-0 flex-1">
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
    ["Se ferme seul", `à ${fmt(d.endsAt, { hour: "2-digit", minute: "2-digit" })} sans activité`],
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

/** Appareils connectés du compte administrateur ALTAIR (v0.796) : 404 pour tout autre compte. */
export default async function ConnectedDevicesPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const { connected, past } = await listAdminDevices(s.user.id, s.sessionId);
  const others = connected.filter((d) => !d.current);
  return (
    <>
      <PageHeader eyebrow="Mon compte" title="Appareils connectés" />
      <div className="w-full max-w-2xl space-y-6" data-connected-devices>
        <section>
          <h2 className="mb-2 px-1 text-lead font-semibold text-fg">Connectés maintenant</h2>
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
          {others.length > 0 ? (
            <ActionForm
              className="mt-3"
              action={disconnectDevicesAction}
              hidden={{ tous: "1" }}
              confirm="Déconnecter tous les autres appareils ? Il faudra y retaper le mot de passe et le code à 6 chiffres."
              submit="Déconnecter tous les autres appareils"
              pending="Déconnexion…"
              buttonClass="h-11 w-full rounded-btn border border-danger/30 bg-surface text-sm font-semibold text-danger"
            />
          ) : (
            <p className="mt-2 px-1 text-xs text-muted">Aucun autre appareil connecté.</p>
          )}
        </section>
        {past.length > 0 && (
          <section>
            <h2 className="mb-2 px-1 text-lead font-semibold text-fg">Déjà utilisés, déconnectés</h2>
            <ul className={box}>
              {past.map((d) => (
                <li key={d.id} className={row} data-past-device>
                  <DeviceName label={d.label} line={`Dernière connexion le ${dateTime(d.lastSeenAt)}`} muted />
                  <ActionForm
                    action={forgetDeviceAction}
                    hidden={{ id: d.id }}
                    submit="Oublier"
                    pending="…"
                    buttonClass="min-h-11 px-1 text-meta font-medium text-muted hover:text-fg"
                  />
                </li>
              ))}
            </ul>
            <p className="mt-2 px-1 text-xs text-muted">
              Un appareil oublié déclenche une alerte s&apos;il se reconnecte.
            </p>
          </section>
        )}
      </div>
    </>
  );
}
