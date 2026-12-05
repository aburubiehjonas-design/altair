import type { Metadata } from "next";
import { Tablet } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { listTablets } from "@/lib/services/tablets";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { PairingForm } from "../../tablettes/pairing-form";
import { EstablishmentPicker } from "../ui";
import { addDeviceAction, renewDeviceAction, revokeDeviceAction } from "./actions";

export const metadata: Metadata = { title: "Tablettes et téléphones HACCP" };

const when = (d: Date | null) => d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "jamais";
/** En ligne : l'appareil a ouvert une page dans les 10 dernières minutes. */
const online = (d: Date | null, now: Date) => !!d && now.getTime() - d.getTime() < 10 * 60_000;

/**
 * Tablettes et téléphones HACCP (v0.193, ouverture directe v0.195) : les appareils qui n'ouvrent que l'HACCP de l'établissement.
 * Appairés une fois, ils s'ouvrent directement, sans code ni salarié.
 */
export default async function HaccpDevicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0]!;
  const now = new Date();
  const all = await listTablets(s.ctx, now);
  const devices = all.filter((t) => t.mode === "haccp" && t.establishmentId === est.id);
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Tablettes et téléphones HACCP"
        actions={<EstablishmentPicker action="/haccp/appareils" establishments={scope.establishments} selected={est.id} />} />

      <div className="max-w-xl">
        <Card>
          <CardTitle>Ajouter un appareil</CardTitle>
          <PairingForm action={addDeviceAction} hidden={{ establishmentId: est.id }} submit="Créer le code d'appairage">
            <label className="block text-[13px] font-medium text-fg/90">Nom
              <input name="name" required maxLength={60} placeholder="Cuisine" className="mt-1.5 h-10 w-full rounded-[10px] border border-border bg-field px-3 text-sm font-normal text-fg shadow-xs placeholder:text-muted" />
            </label>
          </PairingForm>
        </Card>
      </div>

      <Card className="mt-6">
        <CardTitle>Appareils ({devices.length})</CardTitle>
        {!devices.length ? <p className="text-sm text-muted">Aucun appareil.</p> : (
          <ul className="divide-y divide-border">{devices.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 py-3" data-haccp-device>
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent"><Tablet className="h-5 w-5" aria-hidden /></span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-medium">{t.name}
                  {t.paired ? (online(t.lastSeenAt, now) ? <Badge tone="success">En ligne</Badge> : <Badge tone="neutral">Appairé</Badge>) : t.waitingCode ? <Badge tone="warning">Code en attente</Badge> : <Badge tone="danger">Code expiré</Badge>}
                </p>
                {t.paired && <p className="text-xs text-muted">Vu le {when(t.lastSeenAt)}</p>}
              </div>
              <div className="flex flex-wrap items-start gap-2">
                <PairingForm action={renewDeviceAction} hidden={{ id: t.id }} submit="Nouveau code" className="space-y-0"
                  buttonClass="h-9 rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50" />
                <ActionForm action={revokeDeviceAction} hidden={{ id: t.id }} submit="Retirer" confirm={`Retirer « ${t.name} » ?`} className="space-y-0"
                  buttonClass="h-9 rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold text-muted shadow-xs hover:border-danger hover:text-danger" />
              </div>
            </li>
          ))}</ul>
        )}
      </Card>
    </>
  );
}
