"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export type ManagedPhoto = { id: string; name: string; folder: string; aliases: string[] };
export type ManagedFolder = { folder: string; label: string; count: number };
export type MissingRow = { name: string; restaurants: number; products: number };

export const small =
  "inline-flex h-10 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50";
export const iconBtn = "grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg";

/** Fenêtre native (dialogue) : Échap, la croix ou un clic à côté ferment. */
export function Dialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) d.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className="m-auto w-[min(480px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm"
    >
      <div className="flex items-center justify-between border-b border-border px-6 py-4">
        <h2 className="text-lg font-bold">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Fermer" className={iconBtn}>
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="max-h-[75vh] space-y-4 overflow-y-auto px-6 py-5">{children}</div>
    </dialog>
  );
}

export function FolderOptions({ folders, except }: { folders: ManagedFolder[]; except?: string }) {
  return (
    <>
      {folders
        .filter((f) => f.folder !== except)
        .map((f) => (
          <option key={f.folder} value={f.folder}>
            {f.label}
          </option>
        ))}
    </>
  );
}

/** Photos montrées par catégorie avant « Voir les autres » : une rangée sur ordinateur, trois au téléphone. */
export const FIRST = 8;
/** Pendant une recherche : assez pour trouver, sans redessiner des centaines d'images à chaque lettre. */
export const FIRST_FOUND = 24;

export type Open =
  | { kind: "photo"; photo: ManagedPhoto }
  | { kind: "add"; name?: string; folder?: string }
  | { kind: "folder-new" }
  | { kind: "folder-rename"; folder: ManagedFolder }
  | { kind: "folder-delete"; folder: ManagedFolder }
  | null;
