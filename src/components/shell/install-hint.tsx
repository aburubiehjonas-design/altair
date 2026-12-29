"use client";
import { useEffect, useState } from "react";
import { isInstalledApp, useClientValue } from "@/lib/react/use-client-value";
import { Share, SquarePlus } from "lucide-react";

/** Étapes d'installation, par téléphone : la ligne d'Android était cachée dans la dernière étape de l'iPhone (tour 235). */
export function InstallSteps() {
  return (
    <div className="space-y-3 text-sm text-muted">
      <p className="font-medium text-fg">iPhone et iPad</p>
      <ol className="list-decimal space-y-1 pl-5">
        <li>
          Ouvrez ALTAIR dans <span className="text-fg">Safari</span> (pas depuis une autre application).
        </li>
        <li>
          Touchez{" "}
          <span className="inline-flex items-center gap-1 text-fg">
            <Share className="h-3.5 w-3.5" aria-hidden />
            Partager
          </span>
          , le carré avec une flèche.
        </li>
        <li>
          Choisissez{" "}
          <span className="inline-flex items-center gap-1 text-fg">
            <SquarePlus className="h-3.5 w-3.5" aria-hidden />
            Sur l&apos;écran d&apos;accueil
          </span>
          , puis « Ajouter ».
        </li>
      </ol>
      <p className="font-medium text-fg">Android</p>
      <ol className="list-decimal space-y-1 pl-5">
        <li>
          Ouvrez ALTAIR dans <span className="text-fg">Chrome</span>.
        </li>
        <li>Touchez le menu ⋮, en haut à droite, puis « Installer l&apos;application ».</li>
      </ol>
      <p>ALTAIR s&apos;ouvre ensuite en plein écran depuis son icône, comme une application.</p>
    </div>
  );
}

type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

type Device = "installed" | "ios" | "android" | "computer" | null;

/**
 * Carte « ALTAIR sur mon téléphone » de Mon profil (v0.201) : un seul bouton quand le navigateur sait installer
 * (Chrome, Edge, Samsung Internet), une seule ligne sur iPhone (Apple n'autorise aucun bouton d'installation),
 * et sur ordinateur un QR code à scanner avec le téléphone.
 */
export function InstallCard({ qrSvg }: { qrSvg: string | null }) {
  const [evt, setEvt] = useState<InstallPromptEvent | null>(null);
  const detected = useClientValue<Device>(() => {
    const ua = navigator.userAgent;
    return isInstalledApp()
      ? "installed"
      : /iPhone|iPad|iPod/.test(ua)
        ? "ios"
        : /Android/.test(ua)
          ? "android"
          : "computer";
  }, null);
  const [installedNow, setInstalledNow] = useState(false);
  const device: Device = installedNow ? "installed" : detected;
  useEffect(() => {
    const on = (e: Event) => {
      e.preventDefault();
      setEvt(e as InstallPromptEvent);
    };
    const done = () => {
      setInstalledNow(true);
      setEvt(null);
    };
    window.addEventListener("beforeinstallprompt", on);
    window.addEventListener("appinstalled", done);
    return () => {
      window.removeEventListener("beforeinstallprompt", on);
      window.removeEventListener("appinstalled", done);
    };
  }, []);
  if (device === null) return null;
  if (device === "installed")
    return (
      <p className="text-sm text-success" role="status" data-install="installed">
        ALTAIR est installé sur cet appareil.
      </p>
    );
  return (
    <div className="space-y-3" data-install={device}>
      {evt && (
        <button
          type="button"
          onClick={() => {
            void evt.prompt();
            void evt.userChoice.finally(() => setEvt(null));
          }}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-base font-semibold text-white shadow-accent hover:bg-accent-strong sm:w-auto"
        >
          <SquarePlus className="h-5 w-5" aria-hidden />
          Installer sur mon téléphone
        </button>
      )}
      {device === "ios" && (
        <p className="text-sm">
          Touchez <Share className="inline h-4 w-4 align-[-3px] text-accent" aria-label="Partager" /> puis{" "}
          <span className="font-semibold">« Sur l&apos;écran d&apos;accueil »</span>.
        </p>
      )}
      {device === "android" && !evt && (
        <p className="text-sm">
          Menu <span className="font-semibold">⋮</span> de Chrome, puis{" "}
          <span className="font-semibold">« Installer l&apos;application »</span>.
        </p>
      )}
      {device === "computer" && !qrSvg && (
        <p className="text-sm">
          Ouvrez <span className="font-mono text-fg">{`${window.location.host}/profil`}</span> sur votre téléphone, puis
          installez depuis le téléphone.
        </p>
      )}
      {device === "computer" && qrSvg && (
        <div className="flex items-center gap-4">
          <div
            className="h-28 w-28 shrink-0 rounded-lg border border-border bg-white p-1.5"
            role="img"
            aria-label="QR code pour ouvrir ALTAIR sur le téléphone"
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />
          <p className="text-sm">
            Scannez avec l&apos;appareil photo du téléphone, puis installez depuis le téléphone.
          </p>
        </div>
      )}
    </div>
  );
}
