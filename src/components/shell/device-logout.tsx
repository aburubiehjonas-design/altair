"use client";
import { useRef } from "react";
import { LogOut, X } from "lucide-react";
import { unpairDeviceAction } from "@/app/tablette/actions";

/**
 * Bouton « Déconnexion » d'une tablette ou d'un téléphone appairé (HACCP, Achats, borne de pointage), v0.364.
 * Une confirmation explique qu'il faudra un nouveau code ou QR code d'un responsable pour revenir : un appui
 * accidentel en cuisine ne coupe rien.
 */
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
  return (
    <>
      <button
        type="button"
        onClick={() => ref.current?.showModal()}
        data-device-logout
        className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-xs font-semibold text-fg/80 touch-manipulation hover:text-fg"
      >
        <LogOut className="h-4 w-4" aria-hidden />
        <span>Déconnexion</span>
      </button>
      <dialog
        ref={ref}
        aria-label="Déconnecter cet appareil"
        className="m-auto w-[min(420px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm"
        onClick={(e) => {
          if (e.target === ref.current) ref.current?.close();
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
            onClick={() => ref.current?.close()}
            aria-label="Fermer"
            className="-mr-2 grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-surface-2"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <p className="px-6 pt-3 text-sm text-fg/80">
          L&apos;appareil quitte {moduleLabel}. Pour le reconnecter, un responsable crée un nouveau code ou QR code dans{" "}
          <span className="font-medium">Tablettes et téléphones</span>. Vous pourrez aussi vous connecter avec votre
          propre compte.
        </p>
        <form action={unpairDeviceAction} className="grid gap-2 p-6">
          <input type="hidden" name="mode" value={mode} />
          <button
            type="submit"
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-danger text-base font-semibold text-white touch-manipulation"
          >
            <LogOut className="h-5 w-5" aria-hidden />
            Déconnecter l&apos;appareil
          </button>
          <button
            type="button"
            onClick={() => ref.current?.close()}
            className="inline-flex h-12 w-full items-center justify-center rounded-xl border border-border text-base font-semibold touch-manipulation"
          >
            Annuler
          </button>
        </form>
      </dialog>
    </>
  );
}
