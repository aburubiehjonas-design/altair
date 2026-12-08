import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle } from "@/components/ui/primitives";
import type { CanvaStatus } from "@/lib/services/canva";
import type { CanvaKind } from "@/lib/canva/rules";
import { disconnectCanvaAction } from "@/app/(app)/canva/actions";
import { CanvaCreateForm } from "./canva-create-form";

const link = "inline-flex h-10 items-center justify-center rounded-[10px] bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong";

/**
 * Canva dans Ma carte et Affichage (v0.279). Pas encore relié : tutoriel en trois étapes et bouton « Relier mon compte Canva »
 * (il disparaît une fois relié). Relié : nom du compte, création d'un design vierge, « Délier ».
 */
export function CanvaPanel({ status, establishmentId, establishmentName, back, kind, manage, notice, error }: {
  status: CanvaStatus; establishmentId: string; establishmentName?: string; back: string; kind: CanvaKind; manage: boolean; notice?: string | null; error?: string | null;
}) {
  if (!manage) return null;
  const what = kind === "carte" ? "votre carte" : "vos affiches";
  const connectHref = `/connect/oauth/canva?etablissement=${encodeURIComponent(establishmentId)}&retour=${encodeURIComponent(back)}`;
  return (
    <Card className="mb-5" data-canva-panel={status.state}>
      {notice && <div className="mb-3"><Alert tone="success" title={notice} /></div>}
      {error && <div className="mb-3"><Alert tone="danger" title={error} /></div>}
      {status.state === "unavailable" && (
        <>
          <CardTitle>Modifier avec Canva</CardTitle>
          <p className="text-sm text-muted">{status.reason}</p>
        </>
      )}
      {status.state === "disconnected" && (
        <>
          <CardTitle hint="Gratuit : un compte Canva gratuit suffit. Chaque établissement relie son propre compte.">
            Modifier {what} avec Canva{establishmentName ? ` · ${establishmentName}` : ""}
          </CardTitle>
          <ol className="mb-4 list-decimal space-y-1.5 pl-5 text-sm" data-canva-tutorial>
            <li>Pas encore de compte Canva ? Créez-en un gratuitement sur <a className="font-semibold text-accent underline" href="https://www.canva.com/fr_fr/" target="_blank" rel="noreferrer">canva.com</a> avec l&apos;adresse e-mail de l&apos;établissement.</li>
            <li>Cliquez sur « Relier mon compte Canva », puis connectez-vous à Canva avec ce compte.</li>
            <li>Acceptez l&apos;accès demandé par ALTAIR : vous revenez ici, relié.</li>
            <li>Ensuite, « Modifier dans Canva » ouvre {kind === "carte" ? "la carte" : "l'affiche"} dans Canva. Quand vous avez fini, le bouton « Retour » de Canva la ramène dans ALTAIR.</li>
          </ol>
          <a href={connectHref} className={link} data-canva-connect>Relier mon compte Canva</a>
        </>
      )}
      {status.state === "connected" && (
        <>
          <CardTitle hint={<span data-canva-account>Relié au compte « {status.account ?? "Canva"} »{establishmentName ? ` pour ${establishmentName}` : ""}</span>}
            action={<ActionForm action={disconnectCanvaAction} hidden={{ establishmentId }} submit="Délier" pending="…" className="space-y-0"
              confirm="Délier le compte Canva ? Vos designs restent dans votre compte Canva."
              buttonClass="inline-flex h-9 items-center rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold hover:bg-surface-2" />}>
            Canva
          </CardTitle>
          {status.error && (
            <div className="mb-3"><Alert tone="warning" title={status.error}><a className="font-semibold underline" href={connectHref}>Relier de nouveau</a></Alert></div>
          )}
          <CanvaCreateForm establishmentId={establishmentId} kind={kind} />
        </>
      )}
    </Card>
  );
}
