"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";
import { fermerFenetre, ouvrirFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";

/**
 * Bouton qui ouvre une fenêtre (dialogue natif) : « Nouvelle déclaration », « Nouvel inventaire »… (v0.208).
 * Le contenu est rendu par la page (formulaires existants) ; Échap ou la croix ferment.
 */
export function ModalButton({
  label,
  title,
  children,
  id,
  startOpen = false,
}: {
  label: string;
  title: string;
  children: ReactNode;
  id?: string;
  /** Ouverte dès l'arrivée sur la page (lien « Déclarer une perte » d'un lot). */
  startOpen?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (startOpen) ouvrirFenetre(ref.current);
  }, [startOpen]);
  return (
    <>
      <button
        type="button"
        onClick={() => ouvrirFenetre(ref.current)}
        className={buttonClass("primary", "md") + " h-11 gap-2 px-5"}
        data-modal-open={id}
      >
        <Plus className="h-4 w-4" aria-hidden />
        {label}
      </button>
      <dialog
        ref={ref}
        aria-label={title}
        id={id}
        onCancel={surAnnulation}
        className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm"
        onClick={(e) => {
          if (e.target === ref.current) fermerFenetre(ref.current);
        }}
      >
        <div className="flex items-center justify-between border-b border-border px-6 py-5">
          <h2 className="text-xl font-bold">{title}</h2>
          <button
            type="button"
            onClick={() => fermerFenetre(ref.current)}
            aria-label="Fermer"
            className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="max-h-[75vh] overflow-y-auto px-6 py-5">{children}</div>
      </dialog>
    </>
  );
}
