import type { Metadata } from "next";
import { KeyRound, Tablet } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { haccpCodeStatus } from "@/lib/services/haccp-access";
import { listTablets } from "@/lib/services/tablets";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { PairingForm } from "../../tablettes/pairing-form";
import { EstablishmentPicker } from "../ui";
import { addDeviceAction, removeCodeAction, renewDeviceAction, revokeDeviceAction, setCodeAction } from "./actions";

export const metadata: Metadata = { title: "Tablettes et téléphones HACCP" };

const input = "mt-1.5 h-12 w-full rounded-[10px] border border-border bg-field px-3 text-center font-mono text-xl tracking-[0.4em] text-fg shadow-xs";
const when = (d: Date | null) => d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "jamais";
/** En ligne : l'appareil a ouvert une page dans les 10 dernières minutes. */
const online = (d: Date | null, now: Date) => !!d && now.getTime() - d.getTime() < 10 * 60_000;

/**
 * Tablettes et téléphones HACCP (v0.192) : le code unique de l'établissement et les appareils qui ouvrent l'HACCP seul.
 * Aucun compte salarié à créer : l'appareil est appairé une fois, puis s'ouvre avec le code de l'établissement.
 */
export default async function HaccpDevicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("haccp.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0]!;
  const now = new Date();
  const [code, all] = await Promise.all([haccpCodeStatus(s.ctx, est.id, now), listTablets(s.ctx, now)]);
  const devices = all.filter((t) => t.mode === "haccp" && t.establishmentId === est.id);
  return (
    <>
      <PageHeader eyebrow="ALTAIR HACCP" title="Tablettes et téléphones HACCP"
        actions={<EstablishmentPicker action="/haccp/appareils" establishments={scope.establishments} selected={est.id} />} />

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card data-haccp-code={code.set ? "set" : "none"}>
          <CardTitle>
            <span className="inline-flex items-center gap-2"><KeyRound className="h-5 w-5 text-accent" aria-hidden />Code de l&apos;établissement</span>
            {code.set && <Badge tone="success" className="ml-2">Actif</Badge>}
          </CardTitle>
          {code.set && code.lockedUntil && <div className="mb-4"><Alert tone="warning" title={`Bloqué jusqu'à ${code.lockedUntil.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })} (trop d'erreurs)`} /></div>}
          <ActionForm action={setCodeAction} hidden={{ establishmentId: est.id }} reset submit={code.set ? "Changer le code" : "Enregistrer le code"} className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[13px] font-medium text-fg/90">{code.set ? "Nouveau code" : "Code"}
              <input name="pin" type="password" inputMode="numeric" pattern="\d{4,8}" minLength={4} maxLength={8} required autoComplete="new-password" className={input} />
            </label>
            <label className="block text-[13px] font-medium text-fg/90">Retapez le code
              <input name="pin2" type="password" inputMode="numeric" pattern="\d{4,8}" minLength={4} maxLength={8} required autoComplete="new-password" className={input} />
            </label>
          </ActionForm>
          {code.set && (
            <ActionForm action={removeCodeAction} hidden={{ establishmentId: est.id }} submit="Supprimer le code" className="mt-3 space-y-0"
              confirm="Supprimer le code ? Les appareils ouverts se verrouillent et chaque salarié devra utiliser son propre code."
              buttonClass="h-9 rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold text-muted shadow-xs hover:border-danger hover:text-danger" />
          )}
        </Card>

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
