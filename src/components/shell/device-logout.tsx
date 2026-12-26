"use client";
import { FormPending } from "@/components/ui/form-pending";
import { pluriel } from "@/lib/format/pluriel";
import { useRef, useState } from "react";
import { LogOut, X } from "lucide-react";
import { oublierFichiers } from "@/lib/web/oublier-fichiers";
import { unpairDeviceAction } from "@/app/tablette/actions";
import { fermerFenetre, ouvrirFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";

/**
 * Bouton « Déconnexion » d'une tablette ou d'un téléphone appairé (HACCP, Achats, borne de pointage), v0.364.
 * Une confirmation explique qu'il faudra un nouveau code ou QR code d'un responsable pour revenir : un appui
 * accidentel en cuisine ne coupe rien.
 * v0.591 (AP-18, audit applis v0.571) : le bouton rouge se maintient 2 secondes au doigt, sans code : un client ou un
 * salarié de passage ne débranche plus la borne d'un simple appui. Au clavier, l'activation reste directe.
 */
const HOLD_MS = 2000;
function waitingPunches(): number {
  try {
    const v: unknown = JSON.parse(localStorage.getItem("altair-pointeuse-file") ?? "[]");
    return Array.isArray(v) ? v.length : 0;
  } catch {
    return 0;
  }
}
/**
 * Appli HACCP, tour 18 : saisies faites sans réseau encore sur l'appareil ; déconnecté, il ne les enverrait jamais. Lu ici
 * directement : un fichier chargé à la demande manquerait justement quand le réseau est coupé.
 */
function waitingHaccp(): number {
  try {
    const liste = (cle: string): unknown[] => {
      const v: unknown = JSON.parse(localStorage.getItem(cle) ?? "[]");
      return Array.isArray(v) ? v : [];
    };
    const releves = liste("altair:haccp:releves-hors-ligne:v1") as { entries?: unknown[] }[];
    return (
      liste("altair:haccp:actions-hors-ligne:v1").length + releves.reduce((n, b) => n + (b?.entries?.length ?? 0), 0)
    );
  } catch {
    return 0;
  }
}
export function DeviceLogout({
  mode,
  deviceName,
  establishment,
  moduleLabel,
}: {
  mode: "haccp" | "achats" | "pointeuse";
  deviceName: string;
  establishment: string;
  moduleLabel: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [holding, setHolding] = useState(false);
  /** Pointages ou saisies HACCP pas encore envoyés, à ne pas laisser derrière soi. */
  const [waiting, setWaiting] = useState(0);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  const start = () => {
    stop();
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      formRef.current?.requestSubmit();
    }, HOLD_MS);
  };
  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (mode === "pointeuse") setWaiting(waitingPunches());
          if (mode === "haccp") setWaiting(waitingHaccp());
          ouvrirFenetre(ref.current);
        }}
        data-device-logout
        className="inline-flex h-10 min-w-11 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-xs font-semibold text-muted touch-manipulation hover:text-fg"
      >
        <LogOut className="h-4 w-4 shrink-0" aria-hidden />
        <span className="truncate">Déconnexion</span>
      </button>
      <dialog
        ref={ref}
        onCancel={surAnnulation}
        aria-label="Déconnecter cet appareil"
        className="m-auto w-[min(420px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm"
        onClick={(e) => {
          if (e.target === ref.current) fermerFenetre(ref.current);
        }}
      >
        <div className="flex items-start justify-between gap-3 px-6 pt-6">
          <div className="min-w-0">
            <h2 className="text-lg font-bold">Déconnecter cet appareil ?</h2>
            <p className="mt-1 truncate text-sm text-muted">
              {moduleLabel} · {deviceName} · {establishment}
            </p>
          </div>
          <button
            type="button"
            onClick={() => fermerFenetre(ref.current)}
            aria-label="Fermer"
            className="-mr-2 grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-surface-2"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <p className="px-6 pt-3 text-sm text-muted">
          L&apos;appareil quitte {moduleLabel}. Pour le reconnecter, un responsable crée un nouveau code ou QR code dans{" "}
          <span className="font-medium">Tablettes et téléphones</span>. Vous pourrez aussi vous connecter avec votre
          propre compte.
        </p>
        {waiting > 0 && (
          <p
            role="alert"
            className="mx-6 mt-3 rounded-xl border border-warning/40 bg-warning/8 px-4 py-3 text-sm"
            data-device-waiting
          >
            <span className="font-semibold">
              {pluriel(
                waiting,
                mode === "haccp" ? "saisie HACCP" : "pointage",
                mode === "haccp" ? "saisies HACCP" : undefined,
              )}{" "}
              pas encore envoyé{mode === "haccp" ? "e" : ""}
              {waiting > 1 ? "s" : ""}.
            </span>{" "}
            {mode === "haccp"
              ? "Attendez le retour du réseau avant de déconnecter : après 12 heures, elles seraient refusées et à refaire."
              : "Attendez le retour du réseau avant de déconnecter : après 24 heures, le responsable devra les saisir à la main."}
          </p>
        )}
        <form ref={formRef} action={unpairDeviceAction} onSubmit={oublierFichiers} className="grid gap-2 p-6">
          <FormPending />
          <input type="hidden" name="mode" value={mode} />
          <button
            type="submit"
            data-device-unpair
            onClick={(e) => {
              // Doigt ou souris : seul l'appui maintenu envoie (detail > 0). Clavier (detail 0) : envoi direct.
              if (e.detail > 0) e.preventDefault();
            }}
            onPointerDown={start}
            onPointerUp={stop}
            onPointerLeave={stop}
            onPointerCancel={stop}
            onContextMenu={(e) => e.preventDefault()}
            className="relative inline-flex h-12 w-full select-none items-center justify-center gap-2 overflow-hidden rounded-xl bg-danger text-base font-semibold text-white touch-manipulation [-webkit-touch-callout:none]"
          >
            <span
              aria-hidden
              className="absolute inset-y-0 left-0 bg-white/25"
              style={{ width: holding ? "100%" : "0%", transition: holding ? `width ${HOLD_MS}ms linear` : "none" }}
            />
            <LogOut className="relative h-5 w-5" aria-hidden />
            <span className="relative">{holding ? "Continuez d'appuyer…" : "Maintenir pour déconnecter"}</span>
          </button>
          <button
            type="button"
            onClick={() => fermerFenetre(ref.current)}
            className="inline-flex h-12 w-full items-center justify-center rounded-xl border border-border text-base font-semibold touch-manipulation"
          >
            Annuler
          </button>
        </form>
      </dialog>
    </>
  );
}
