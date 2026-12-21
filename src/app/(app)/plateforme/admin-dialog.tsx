"use client";
import { useRef, type ReactNode } from "react";
import { X } from "lucide-react";

/**
 * Bouton qui ouvre une petite fenêtre de l'administration (refonte v0.660) : « Se connecter » avec son motif, « Suspendre »,
 * « Renommer », « Ajouter au groupe ». Remplace les menus déroulants qui sortaient de l'écran sur téléphone et le champ
 * « Motif » répété sur chaque ligne de la liste. Le formulaire (avec ses contrôles) est rendu par la page.
 */
export function AdminDialog({
  trigger,
  triggerClass,
  triggerLabel,
  title,
  children,
  id,
}: {
  trigger: ReactNode;
  triggerClass: string;
  /** Nom lu par les lecteurs d'écran quand le bouton n'affiche qu'une icône. */
  triggerLabel?: string;
  title: string;
  children: ReactNode;
  id?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => ref.current?.showModal()}
        className={triggerClass}
        aria-label={triggerLabel}
        aria-haspopup="dialog"
        data-admin-dialog-open={id}
      >
        {trigger}
      </button>
      <dialog
        ref={ref}
        aria-label={title}
        id={id}
        className="m-auto w-[min(440px,calc(100vw-2rem))] rounded-2xl border border-border bg-surface p-0 text-left text-fg shadow-float backdrop:bg-fg/30"
        onClick={(e) => {
          if (e.target === ref.current) ref.current?.close();
        }}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <h2 className="text-lead font-semibold">{title}</h2>
          <button
            type="button"
            onClick={() => ref.current?.close()}
            aria-label="Fermer"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div className="max-h-[75vh] overflow-y-auto px-5 py-4 text-sm">{children}</div>
      </dialog>
    </>
  );
}
