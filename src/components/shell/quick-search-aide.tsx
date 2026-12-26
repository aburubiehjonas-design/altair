"use client";
/** Fenêtre des raccourcis clavier. */
import { X } from "lucide-react";
import { fermerFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";
import { GO_KEYS } from "@/lib/shell/quick";
import type { RefObject } from "react";
import type { QuickSearchProps } from "./quick-search-etat";

/** Cadre commun aux deux fenêtres. */
export const box =
  "m-auto rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm";

export function AideRaccourcis({
  help,
  categories,
  ctrl,
}: { help: RefObject<HTMLDialogElement | null> } & Pick<QuickSearchProps, "categories" | "ctrl">) {
  return (
    <dialog
      ref={help}
      aria-label="Raccourcis clavier"
      data-shortcuts-help
      onCancel={surAnnulation}
      className={`${box} w-[min(460px,calc(100vw-2rem))]`}
      onClick={(e) => {
        if (e.target === help.current) fermerFenetre(help.current);
      }}
    >
      <div className="flex items-center justify-between border-b border-border px-5 py-4">
        <h2 className="text-lg font-bold">Raccourcis clavier</h2>
        <button
          type="button"
          onClick={() => fermerFenetre(help.current)}
          aria-label="Fermer"
          className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2"
        >
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 px-5 py-4 text-sm">
        {[
          [`${ctrl} ou /`, "Rechercher"],
          ["N", "Nouveau (le bouton « Nouveau… » de la page)"],
          ...GO_KEYS.filter((k) => k.code === "accueil" || categories.some((c) => c.code === k.code)).map((k) => [
            `G puis ${k.key.toUpperCase()}`,
            k.label,
          ]),
          ["?", "Cette aide"],
          ["Échap", "Fermer une fenêtre"],
        ].map(([k, v]) => (
          <div key={k} className="contents">
            <dt>
              <kbd className="rounded-md border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-xs">{k}</kbd>
            </dt>
            <dd className="text-muted">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="border-t border-border px-5 py-3 text-xs text-muted">
        Facultatifs, à l&apos;ordinateur seulement ; inactifs pendant la saisie dans un champ.
      </p>
    </dialog>
  );
}
