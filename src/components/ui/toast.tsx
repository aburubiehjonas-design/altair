"use client";
import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { CircleCheck, TriangleAlert, X } from "lucide-react";
import { insecable } from "@/lib/format/espaces";

/**
 * Accusé de réception unique (UX-22, lot 3 UX) : après une action, le message s'affiche à côté du bouton ; s'il est hors
 * de l'écran (formulaire en bas de page, fenêtre fermée), le même message apparaît aussi en bas de l'écran, au-dessus de
 * la barre du téléphone, 5 secondes. Un refus pendant qu'une fenêtre est ouverte s'affiche dans cette fenêtre : derrière,
 * il était grisé, caché par une fenêtre haute, impossible à fermer et muet pour un lecteur d'écran (C14-193). `ToastHost` est posé une fois dans la mise en page racine.
 */
type Ton = "ok" | "erreur";
type Toast = { id: number; text: string; ton: Ton; ms: number; dans: Element | null };
let current: Toast | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** Rend le numéro du message, pour le retirer avant la fin (`hideToast`). */
export function showToast(text: string, ton: Ton = "ok", ms = ton === "erreur" ? 12_000 : 5000): number {
  const dans = ton === "erreur" ? ([...document.querySelectorAll("dialog[open]")].at(-1) ?? null) : null;
  current = { id: ++seq, text, ton, ms, dans };
  emit();
  return seq;
}

/** Ajoute une phrase au message déjà affiché, sans l'effacer (« Réglages enregistrés. Votre saisie est retrouvée. »). */
export function joindreToast(text: string, ton: Ton = "ok", avant = false): void {
  const deja = current;
  if (!deja) showToast(text, ton);
  else showToast(avant ? `${text} ${deja.text}` : `${deja.text} ${text}`, deja.ton === "erreur" ? deja.ton : ton);
}

export const hideToast = (id: number) => {
  if (current?.id === id) {
    current = null;
    emit();
  }
};

/** Vrai si l'élément est (au moins en partie) visible dans la fenêtre. */
export function inViewport(el: Element | null): boolean {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.bottom > 0 && r.top < window.innerHeight;
}

export function ToastHost() {
  const t = useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
  useEffect(() => {
    if (!t) return;
    const timer = setTimeout(() => hideToast(t.id), t.ms);
    // Fenêtre fermée avant la fin : le message reste, sur la page.
    const sortir = () => {
      current = { ...t, dans: null };
      emit();
    };
    t.dans?.addEventListener("close", sortir);
    return () => {
      clearTimeout(timer);
      t.dans?.removeEventListener("close", sortir);
    };
  }, [t]);
  const host = (
    <div
      // Dans une fenêtre, la zone arrive avec son texte : seul « alert » est alors lu à voix haute.
      role={t?.dans ? "alert" : "status"}
      aria-live={t?.dans ? "assertive" : "polite"}
      data-toast-host
      popover={t?.dans ? "manual" : undefined}
      ref={(el) => {
        if (t?.dans && el?.showPopover && !el.matches(":popover-open")) el.showPopover();
      }}
      className="pointer-events-none fixed inset-x-0 top-auto m-0 w-full max-w-none border-0 bg-transparent bottom-[calc(var(--tabbar-h,0px)+1rem)] z-[60] flex justify-center px-4 lg:bottom-[calc(var(--tabbar-h,0px)+1.5rem)] print:hidden"
    >
      {t && (
        <div
          key={t.id}
          data-toast
          // Posé sur le bouton du bas de l'écran : un toucher n'importe où l'efface, sans viser la croix (appli HACCP, tour 25).
          onClick={() => hideToast(t.id)}
          className="pointer-events-auto flex max-w-[min(560px,100%)] animate-pop items-center gap-3 rounded-2xl bg-fg px-4 py-3 text-sm font-medium text-white shadow-float"
        >
          {t.ton === "erreur" ? (
            <TriangleAlert aria-hidden className="h-5 w-5 shrink-0 text-ok-soft" />
          ) : (
            <CircleCheck aria-hidden className="h-5 w-5 shrink-0 text-ok-soft" />
          )}
          {/* Texte en contenu CSS : la même phrase reste une seule fois dans la page (le message à côté du bouton). */}
          <span data-toast-text={insecable(t.text)} className="min-w-0 flex-1 before:content-[attr(data-toast-text)]" />
          <button
            type="button"
            onClick={() => hideToast(t.id)}
            aria-label="Fermer"
            className="-mr-1 grid h-8 w-8 shrink-0 place-items-center rounded-full hover:bg-white/10 pointer-coarse:h-11 pointer-coarse:w-11"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
  return t?.dans ? createPortal(host, t.dans) : host;
}
