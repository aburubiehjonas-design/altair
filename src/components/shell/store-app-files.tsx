"use client";
import { useEffect, useState } from "react";
import { appFileLinkAction } from "@/lib/web/app-file-actions";
import { isAppFileRoute } from "@/lib/pwa/app-files";

/** Dans une application des stores ? (identité « AltairApp/<code> » ajoutée par l'application native) */
export const inStoreApp = () => typeof navigator !== "undefined" && /\bAltairApp\//.test(navigator.userAgent);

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
  const r = await appFileLinkAction(href).catch(() => ({ error: "Réseau indisponible : réessayez." }));
  if ("url" in r) {
    window.location.href = r.url;
    return null;
  }
  return r.error;
}

/**
 * Applications des stores (v0.590, audit des applis AP-01/AP-02) : chaque lien ou formulaire vers un fichier ALTAIR
 * (PDF, export, document, fiche de paie) s'ouvre dans le navigateur du téléphone, qui sait l'afficher, l'enregistrer et
 * le partager. Un message court s'affiche pendant la préparation, ou en cas d'échec.
 */
export function StoreAppFiles() {
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);
  useEffect(() => {
    if (!inStoreApp()) return;
    const go = (path: string) => {
      setMsg({ text: "Ouverture du fichier…", error: false });
      void openAppFile(path).then((err) => {
        if (err) setMsg({ text: err, error: true });
        else setTimeout(() => setMsg(null), 4000);
      });
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a) return;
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
      if (!f || e.defaultPrevented || (f.method || "get").toLowerCase() !== "get") return;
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
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, []);
  if (!msg) return null;
  return (
    <div
      role={msg.error ? "alert" : "status"}
      data-app-file-status={msg.error ? "error" : "pending"}
      className={`print:hidden fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-50 mx-auto max-w-md rounded-xl border px-4 py-3 text-sm font-medium shadow-lg ${msg.error ? "border-danger/30 bg-bg text-danger" : "border-border bg-bg text-fg"}`}
      onClick={() => setMsg(null)}
    >
      {msg.text}
    </div>
  );
}
