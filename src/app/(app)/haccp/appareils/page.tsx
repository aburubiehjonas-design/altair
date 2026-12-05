import type { Metadata } from "next";
import { KeyRound, Smartphone, Tablet } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { haccpCodeStatus } from "@/lib/services/haccp-access";
import { listTablets } from "@/lib/services/tablets";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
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
 * Tablettes et téléphones HACCP (v0.191) : le code unique de l'établissement et les appareils qui ouvrent l'HACCP seul.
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
        description="Une tablette en cuisine ou un téléphone qui n'ouvre que l'HACCP, avec un seul code fixé par l'établissement. Pas de compte salarié à créer, pas de nom à choisir : on tape le code et on fait ses relevés."
        actions={<EstablishmentPicker action="/haccp/appareils" establishments={scope.establishments} selected={est.id} />} />

      <ol className="mb-6 grid gap-3 sm:grid-cols-3" aria-label="En trois étapes">
        {[
          { n: 1, t: "Fixez le code", d: "4 à 8 chiffres, le même pour tous les appareils de l'établissement." },
          { n: 2, t: "Ajoutez l'appareil", d: "Un code d'appairage s'affiche : tapez-le ou scannez le QR code sur la tablette ou le téléphone." },
          { n: 3, t: "C'est prêt", d: "L'appareil n'ouvre que l'HACCP. Il se verrouille seul après 5 minutes sans toucher l'écran." },
        ].map((x) => (
          <li key={x.n} className="flex gap-3 rounded-2xl border border-border bg-surface p-4 shadow-xs">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent text-sm font-semibold text-white">{x.n}</span>
            <span><span className="block font-semibold">{x.t}</span><span className="block text-xs text-muted">{x.d}</span></span>
          </li>
        ))}
      </ol>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card data-haccp-code={code.set ? "set" : "none"}>
          <CardTitle hint={`Établissement : ${est.name}`}>
            <span className="inline-flex items-center gap-2"><KeyRound className="h-5 w-5 text-accent" aria-hidden />Code de l&apos;établissement</span>
          </CardTitle>
          {code.set ? (
            <div className="mb-4 space-y-2">
              <p className="flex flex-wrap items-center gap-2 text-sm"><Badge tone="success">Code actif</Badge><span className="text-muted">modifié le {when(code.updatedAt)}{code.updatedByName ? ` par ${code.updatedByName}` : ""}</span></p>
              {code.lockedUntil && <Alert tone="warning" title={`Trop d'erreurs de code : accès bloqué jusqu'à ${code.lockedUntil.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })}.`}>Changer le code débloque aussitôt.</Alert>}
            </div>
          ) : (
            <div className="mb-4"><Alert tone="info" title="Aucun code pour l'instant">Sans code, chaque salarié touche son nom sur la tablette et tape son propre code PIN.</Alert></div>
          )}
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
          <p className="mt-4 text-xs leading-relaxed text-muted">Les relevés faits avec ce code sont signés par l&apos;appareil (par exemple « Tablette HACCP · Cuisine »), horodatés et non modifiables. Changez le code quand un salarié quitte l&apos;équipe.</p>
        </Card>

        <Card>
          <CardTitle hint="Tablette fixée en cuisine ou téléphone du restaurant.">Ajouter une tablette ou un téléphone</CardTitle>
          <PairingForm action={addDeviceAction} hidden={{ establishmentId: est.id }} submit="Créer le code d'appairage">
            <label className="block text-[13px] font-medium text-fg/90">Nom de l&apos;appareil
              <input name="name" required maxLength={60} placeholder="Cuisine, Plonge, Téléphone du chef…" className="mt-1.5 h-10 w-full rounded-[10px] border border-border bg-field px-3 text-sm font-normal text-fg shadow-xs placeholder:text-muted" />
            </label>
          </PairingForm>
          <div className="mt-4 rounded-xl bg-surface-2 p-3 text-xs leading-relaxed text-muted">
            <p className="mb-1 flex items-center gap-2 font-semibold text-fg"><Smartphone className="h-4 w-4" aria-hidden />Sur un téléphone</p>
            Scannez le QR code avec l&apos;appareil photo, puis dans le navigateur : « Ajouter à l&apos;écran d&apos;accueil » (iPhone : bouton Partager ; Android : menu ⋮). L&apos;icône ALTAIR ouvre alors directement l&apos;HACCP.
          </div>
        </Card>
      </div>

      <Card className="mt-6">
        <CardTitle hint={`${est.name} · ${devices.length} appareil(s)`}>Appareils HACCP</CardTitle>
        {!devices.length ? <EmptyState title="Aucun appareil pour l'instant">Ajoutez la tablette de la cuisine : elle reçoit un code à taper une seule fois.</EmptyState> : (
          <ul className="divide-y divide-border">{devices.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 py-3" data-haccp-device>
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent"><Tablet className="h-5 w-5" aria-hidden /></span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-medium">{t.name}
                  {t.paired ? (online(t.lastSeenAt, now) ? <Badge tone="success">En ligne</Badge> : <Badge tone="neutral">Appairé</Badge>) : t.waitingCode ? <Badge tone="warning">Code en attente</Badge> : <Badge tone="danger">Code expiré</Badge>}
                </p>
                <p className="text-xs text-muted">{t.paired ? `Dernière activité : ${when(t.lastSeenAt)}` : "Pas encore appairé"} · ajouté par {t.createdByName}</p>
              </div>
              <div className="flex flex-wrap items-start gap-2">
                <PairingForm action={renewDeviceAction} hidden={{ id: t.id }} submit={t.paired ? "Remplacer l'appareil" : "Nouveau code"} className="space-y-0"
                  buttonClass="h-9 rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50" />
                <ActionForm action={revokeDeviceAction} hidden={{ id: t.id }} submit="Retirer" confirm={`Retirer « ${t.name} » ? Il n'aura plus accès à ALTAIR.`} className="space-y-0"
                  buttonClass="h-9 rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold text-muted shadow-xs hover:border-danger hover:text-danger" />
              </div>
            </li>
          ))}</ul>
        )}
        <p className="mt-3 text-xs text-muted">Appareil perdu ou volé : « Retirer » coupe son accès immédiatement.</p>
      </Card>
    </>
  );
}
