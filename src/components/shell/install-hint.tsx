"use client";
import { useEffect, useState } from "react";
import { Share, SquarePlus, X } from "lucide-react";

const KEY = "altair.installation.masquee";

/** Étapes d'installation (aussi affichées sur la page « Mon profil »). */
export function InstallSteps() {
  return (
    <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
      <li>Ouvrez ALTAIR dans <span className="text-fg">Safari</span> sur l&apos;iPhone (pas depuis une autre application).</li>
      <li>Touchez <span className="inline-flex items-center gap-1 text-fg"><Share className="h-3.5 w-3.5" aria-hidden />Partager</span> en bas de l&apos;écran.</li>
      <li>Choisissez <span className="inline-flex items-center gap-1 text-fg"><SquarePlus className="h-3.5 w-3.5" aria-hidden />Sur l&apos;écran d&apos;accueil</span>, puis « Ajouter ».</li>
      <li>ALTAIR s&apos;ouvre ensuite en plein écran depuis son icône, comme une application. Sur Android : menu ⋮ de Chrome, « Installer l&apos;application ».</li>
    </ol>
  );
}

/** Bandeau discret sur iPhone/iPad, tant que le site n'est pas installé et que l'utilisateur ne l'a pas masqué. */
export function InstallHint() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    let dismissed = false;
    try { dismissed = window.localStorage.getItem(KEY) === "1"; } catch { /* stockage indisponible */ }
    setShow(ios && !standalone && !dismissed);
  }, []);
  if (!show) return null;
  const hide = () => { try { window.localStorage.setItem(KEY, "1"); } catch { /* rien */ } setShow(false); };
  return (
    <div role="status" className="print:hidden mb-4 flex items-start gap-3 rounded-xl border border-accent/30 bg-accent-soft px-4 py-3 text-sm lg:hidden">
      <div className="flex-1">
        <p className="font-semibold">Installez ALTAIR sur votre iPhone</p>
        <p className="mt-0.5 text-muted">Touchez <Share className="inline h-3.5 w-3.5 align-[-2px]" aria-label="Partager" /> puis « Sur l&apos;écran d&apos;accueil » : ALTAIR s&apos;ouvrira en plein écran comme une application.</p>
      </div>
      <button type="button" onClick={hide} aria-label="Masquer" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted hover:text-fg"><X className="h-4 w-4" /></button>
    </div>
  );
}

type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

/** Bouton « Installer l'application » (Chrome et Edge sur Android, ordinateur) ; rien sur iPhone/iPad, ni si ALTAIR est déjà installé. */
export function InstallButton() {
  const [evt, setEvt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    setInstalled(window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
    const on = (e: Event) => { e.preventDefault(); setEvt(e as InstallPromptEvent); };
    const done = () => { setInstalled(true); setEvt(null); };
    window.addEventListener("beforeinstallprompt", on);
    window.addEventListener("appinstalled", done);
    return () => { window.removeEventListener("beforeinstallprompt", on); window.removeEventListener("appinstalled", done); };
  }, []);
  if (installed) return <p className="text-sm text-success" role="status">ALTAIR est déjà installé sur cet appareil.</p>;
  if (!evt) return null;
  return (
    <button type="button" onClick={() => { void evt.prompt(); void evt.userChoice.finally(() => setEvt(null)); }}
      className="inline-flex h-11 items-center gap-2 rounded-xl bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white">
      <SquarePlus className="h-4 w-4" aria-hidden />Installer l&apos;application sur cet appareil
    </button>
  );
}

type Device = "installed" | "ios" | "android" | "computer" | null;

/**
 * Carte « ALTAIR sur mon téléphone » de Mon profil (v0.201) : un seul bouton quand le navigateur sait installer
 * (Chrome, Edge, Samsung Internet), une seule ligne sur iPhone (Apple n'autorise aucun bouton d'installation),
 * et sur ordinateur un QR code à scanner avec le téléphone.
 */
export function InstallCard({ qrSvg }: { qrSvg: string | null }) {
  const [evt, setEvt] = useState<InstallPromptEvent | null>(null);
  const [device, setDevice] = useState<Device>(null);
  useEffect(() => {
    const ua = navigator.userAgent;
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setDevice(standalone ? "installed" : /iPhone|iPad|iPod/.test(ua) ? "ios" : /Android/.test(ua) ? "android" : "computer");
    const on = (e: Event) => { e.preventDefault(); setEvt(e as InstallPromptEvent); };
    const done = () => { setDevice("installed"); setEvt(null); };
    window.addEventListener("beforeinstallprompt", on);
    window.addEventListener("appinstalled", done);
    return () => { window.removeEventListener("beforeinstallprompt", on); window.removeEventListener("appinstalled", done); };
  }, []);
  if (device === null) return null;
  if (device === "installed") return <p className="text-sm text-success" role="status" data-install="installed">ALTAIR est installé sur cet appareil.</p>;
  return (
    <div className="space-y-3" data-install={device}>
      {evt && (
        <button type="button" onClick={() => { void evt.prompt(); void evt.userChoice.finally(() => setEvt(null)); }}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-base font-semibold text-white shadow-accent hover:bg-accent-strong sm:w-auto">
          <SquarePlus className="h-5 w-5" aria-hidden />Installer sur mon téléphone
        </button>
      )}
      {device === "ios" && (
        <p className="text-sm">Touchez <Share className="inline h-4 w-4 align-[-3px] text-accent" aria-label="Partager" /> puis <span className="font-semibold">« Sur l&apos;écran d&apos;accueil »</span>.</p>
      )}
      {device === "android" && !evt && (
        <p className="text-sm">Menu <span className="font-semibold">⋮</span> de Chrome, puis <span className="font-semibold">« Installer l&apos;application »</span>.</p>
      )}
      {device === "computer" && !qrSvg && (
        <p className="text-sm">Ouvrez <span className="font-mono text-fg">{`${window.location.host}/profil`}</span> sur votre téléphone, puis installez depuis le téléphone.</p>
      )}
      {device === "computer" && qrSvg && (
        <div className="flex items-center gap-4">
          <div className="h-28 w-28 shrink-0 rounded-lg border border-border bg-white p-1.5" role="img" aria-label="QR code pour ouvrir ALTAIR sur le téléphone" dangerouslySetInnerHTML={{ __html: qrSvg }} />
          <p className="text-sm">Scannez avec l&apos;appareil photo du téléphone, puis installez depuis le téléphone.</p>
        </div>
      )}
    </div>
  );
}
