"use client";
import { FICHIER_COUPURE, selonPanne } from "@/lib/web/coupure-reseau";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { appFileLinkAction } from "@/lib/web/app-file-actions";
import { inPhoneBrowser, isAppFileRoute, isPhotoRoute } from "@/lib/pwa/app-files";
import type { ViewerDoc } from "@/components/ui/photo-viewer";

const Visionneuse = dynamic(() => import("@/components/ui/photo-viewer").then((m) => m.Visionneuse), { ssr: false });

/** Dans une application des stores ? (identité « AltairApp/<code> » ajoutée par l'application native) */
export const inStoreApp = () => typeof navigator !== "undefined" && /\bAltairApp\//.test(navigator.userAgent);

interface BrowserPlugin {
  open(o: { url: string; presentationStyle?: "fullscreen" | "popover" }): Promise<void>;
}
/** Module « Browser » de l'application native (@capacitor/browser), s'il est présent. */
function inAppBrowser(): BrowserPlugin | null {
  const cap = (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        isPluginAvailable?: (n: string) => boolean;
        Plugins?: Record<string, unknown>;
        registerPlugin?: (n: string) => unknown;
      };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.() || !cap.isPluginAvailable?.("Browser")) return null;
  return ((cap.Plugins?.Browser ?? cap.registerPlugin?.("Browser")) as BrowserPlugin | undefined) ?? null;
}

interface AppPlugin {
  addListener(e: "appUrlOpen", fn: (d: { url: string }) => void): Promise<{ remove: () => Promise<void> }>;
}
/** Écoute les liens altair.paris qui ouvrent l'appli (module « App » de l'application native), s'il est là. */
async function appUrlListener(fn: (url: string) => void): Promise<{ remove: () => Promise<void> } | null> {
  const cap = (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        isPluginAvailable?: (n: string) => boolean;
        Plugins?: Record<string, unknown>;
        registerPlugin?: (n: string) => unknown;
      };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.() || !cap.isPluginAvailable?.("App")) return null;
  const app = (cap.Plugins?.App ?? cap.registerPlugin?.("App")) as AppPlugin | undefined;
  return app ? app.addListener("appUrlOpen", (d) => fn(d.url)).catch(() => null) : null;
}

/** Lien interne vers un fichier, ou une page ouverte en « nouvel onglet » (qui partirait dans Safari sans la session). */
function fileHref(a: HTMLAnchorElement): string | null {
  const raw = a.getAttribute("href");
  if (!raw || a.dataset.orderPdf !== undefined || a.dataset.appFile === "non") return null;
  let u: URL;
  try {
    u = new URL(raw, window.location.href);
  } catch {
    return null;
  }
  if (u.origin !== window.location.origin) return null;
  const path = `${u.pathname}${u.search}`;
  return isAppFileRoute(u.pathname) ? path : null;
}

/** Les photos posées à côté de celle qu'on touche (recto, verso) se feuillettent ; sinon elle seule. */
function photosAutour(a: HTMLAnchorElement): { docs: ViewerDoc[]; at: number } {
  const voisines = [...(a.parentElement?.querySelectorAll<HTMLAnchorElement>("a[href]") ?? [])].filter((x) =>
    isPhotoRoute(x.pathname),
  );
  const docs = voisines.map((x) => ({
    src: `${x.pathname}${x.search}`,
    label: x.getAttribute("aria-label") || x.querySelector("img")?.alt || "Photo",
  }));
  return { docs, at: voisines.indexOf(a) };
}

/**
 * Ouvre un fichier ALTAIR : dans une application des stores, dans le navigateur du téléphone par un lien signé (sa vue web
 * ne sait pas enregistrer un fichier, AP-01) ; ailleurs, comme un lien ordinaire. Renvoie un message d'erreur ou null.
 */
export async function openAppFile(href: string, opts: { newTab?: boolean } = {}): Promise<string | null> {
  if (!inStoreApp()) {
    if (opts.newTab) window.open(href, "_blank", "noopener");
    else window.location.assign(href);
    return null;
  }
  const r = await appFileLinkAction(href).catch((e: unknown) => ({ error: selonPanne(e, FICHIER_COUPURE) }));
  if ("url" in r) {
    // AP2-04 (audit applis v0.705, lot 3) : avec le module « Browser » (nouvelle version des applis du lot 3), le fichier s'ouvre
    // dans une fenêtre du navigateur par-dessus l'appli (Safari intégré, onglet Chrome) : on le lit, l'enregistre ou le
    // partage, puis « OK » ramène dans l'appli. Les applis plus anciennes l'ouvrent dans le navigateur du téléphone.
    const browser = inAppBrowser();
    if (browser)
      await browser.open({ url: r.url, presentationStyle: "fullscreen" }).catch(() => {
        window.location.href = r.url;
      });
    else window.location.href = r.url;
    return null;
  }
  return r.error;
}

/** Page publique (sans connexion) ouverte par le navigateur du téléphone : l'appli, elle, ne montre que son module. */
async function openPublicPage(href: string) {
  const url = inPhoneBrowser(new URL(href, window.location.href).href);
  const browser = inAppBrowser();
  if (!browser) window.location.href = url;
  else
    await browser.open({ url, presentationStyle: "fullscreen" }).catch(() => {
      window.location.href = url;
    });
}

/**
 * Applications des stores (v0.590, audit des applis AP-01/AP-02) : chaque lien ou formulaire vers un fichier ALTAIR
 * (PDF, export, document, fiche de paie) s'ouvre dans le navigateur du téléphone, qui sait l'afficher, l'enregistrer et
 * le partager. Un message court s'affiche pendant la préparation, ou en cas d'échec.
 */
export function StoreAppFiles() {
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);
  const [photos, setPhotos] = useState<{ docs: ViewerDoc[]; at: number | null } | null>(null);
  useEffect(() => {
    if (!inStoreApp()) return;
    // AP2-05 (lot 3) : service worker dans toutes les applis, pour rouvrir sans réseau les pages d'arrivée (public/sw.js).
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    // Appli HACCP, tour 31 : deux appuis rapides ouvraient et fabriquaient deux fois le même fichier.
    let enCours: string | null = null;
    const go = (path: string) => {
      if (enCours === path) return;
      enCours = path;
      setMsg({ text: "Ouverture du fichier…", error: false });
      void openAppFile(path).then((err) => {
        enCours = null;
        if (err) setMsg({ text: err, error: true });
        else setTimeout(() => setMsg(null), 4000);
      });
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a) return;
      // Page pour les clients (allergènes) : dans l'appli, elle tombait sur « Cette page appartient à un autre module ».
      if (a.dataset.pagePublique !== undefined) {
        e.preventDefault();
        void openPublicPage(a.href);
        return;
      }
      if (a.origin === window.location.origin && isPhotoRoute(a.pathname)) {
        e.preventDefault();
        e.stopPropagation();
        setPhotos(photosAutour(a));
        return;
      }
      const path = fileHref(a);
      if (!path) {
        // Page ALTAIR en « nouvel onglet » : dans l'application, elle partirait dans Safari sans la session ; elle s'ouvre
        // sur place (retour par le bouton ou le geste retour).
        const raw = a.getAttribute("href") ?? "";
        if (a.target === "_blank" && raw.startsWith("/") && !raw.startsWith("//") && a.dataset.appFile !== "non") {
          e.preventDefault();
          window.location.assign(raw);
        }
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      go(path);
    };
    const onSubmit = (e: SubmitEvent) => {
      const f = e.target as HTMLFormElement | null;
      // `getAttribute` : un champ nommé « method » (valorisation du stock, plan de nettoyage) remplace `form.method` (tour 125).
      if (!f || e.defaultPrevented || (f.getAttribute("method") || "get").toLowerCase() !== "get") return;
      const action = f.getAttribute("action");
      if (!action) return;
      let u: URL;
      try {
        u = new URL(action, window.location.href);
      } catch {
        return;
      }
      if (u.origin !== window.location.origin || !isAppFileRoute(u.pathname)) return;
      const q = new URLSearchParams();
      for (const [k, v] of new FormData(f, e.submitter)) if (typeof v === "string") q.append(k, v);
      e.preventDefault();
      go(`${u.pathname}${q.size ? `?${q.toString()}` : ""}`);
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    // AP2-03 (lot 3) : un lien altair.paris ouvert depuis un e-mail ou un message lance l'appli ; le module « App » le
    // signale ici, et la page demandée s'ouvre (même site seulement).
    const opened = appUrlListener((url) => {
      try {
        const u = new URL(url);
        // Audit applis 23/12 (tour 6) : lien d'appli (universal link) suivi seulement en https vers ALTAIR lui-même.
        if (
          u.protocol === "https:" &&
          u.host === window.location.host &&
          `${u.pathname}${u.search}` !== `${location.pathname}${location.search}`
        )
          window.location.assign(u.href);
      } catch {
        /* adresse illisible : on reste sur la page */
      }
    });
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
      void opened.then((h) => h?.remove());
    };
  }, []);
  return (
    <>
      {photos && (
        <Visionneuse
          docs={photos.docs}
          at={photos.at}
          onAt={(at) => setPhotos(at === null ? null : { ...photos, at })}
        />
      )}
      {msg && (
        <div
          role={msg.error ? "alert" : "status"}
          data-app-file-status={msg.error ? "error" : "pending"}
          className={`print:hidden fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-50 mx-auto max-w-md rounded-xl border px-4 py-3 text-sm font-medium shadow-lg ${msg.error ? "border-danger/30 bg-bg text-danger" : "border-border bg-bg text-fg"}`}
          onClick={() => setMsg(null)}
        >
          {msg.text}
        </div>
      )}
    </>
  );
}
