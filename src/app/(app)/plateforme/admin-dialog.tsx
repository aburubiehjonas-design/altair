"use client";
import { useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { fermerFenetre, ouvrirFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";

/**
 * Bouton qui ouvre une petite fenêtre de l'administration (refonte v0.660) : « Se connecter » avec son motif, « Suspendre »,
 * « Renommer », « Ajouter au groupe ». Remplace les menus déroulants qui sortaient de l'écran sur téléphone et le champ
 * « Motif » répété sur chaque ligne de la liste. Le contenu n'est monté qu'à la première ouverture (C14-003) : une liste de
 * 25 clients n'embarque plus 50 formulaires cachés.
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
  const [opened, setOpened] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpened(true);
          ouvrirFenetre(ref.current);
        }}
        className={triggerClass}
        aria-label={triggerLabel}
        aria-haspopup="dialog"
        data-admin-dialog-open={id}
      >
        {trigger}
      </button>
      <dialog
        ref={ref}
        onCancel={surAnnulation}
        aria-label={title}
        id={id}
        className="m-auto w-[min(440px,calc(100vw-2rem))] rounded-2xl border border-border bg-surface p-0 text-left text-fg shadow-float backdrop:bg-fg/30"
        onClick={(e) => {
          if (e.target === ref.current) fermerFenetre(ref.current);
        }}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          {/* Un guillemet ne reste jamais seul en bout de ligne. */}
          <h2 className="text-lead font-semibold">{title.replace(/« /g, "«\u00a0").replace(/ »/g, "\u00a0»")}</h2>
          <button
            type="button"
            onClick={() => fermerFenetre(ref.current)}
            aria-label="Fermer"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div className="max-h-[75vh] overflow-y-auto px-5 py-4 text-sm">{opened ? children : null}</div>
      </dialog>
    </>
  );
}
