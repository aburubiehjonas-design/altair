"use client";
import { FolderInput, FolderPlus, ImagePlus, Search, Trash2, X } from "lucide-react";
import { Select, buttonClass } from "@/components/ui/primitives";
import { deleteLibraryPhotosAction, moveLibraryPhotosAction } from "./actions";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { FolderOptions, iconBtn, small } from "./commun";
import type { Etat } from "./etat";

/** Boutons d'ajout et recherche. */
export function Outils({ e }: { e: Etat }) {
  const { photos, search, searching, allFolders, setSearch, setOpen, setMsg } = e;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <button
        type="button"
        className={small}
        onClick={() => {
          setMsg(null);
          setOpen({ kind: "add" });
        }}
        data-library-add
      >
        <ImagePlus className="h-4 w-4" aria-hidden /> Produit
      </button>
      <button
        type="button"
        className={small}
        onClick={() => {
          setMsg(null);
          setOpen({ kind: "folder-new" });
        }}
        data-library-folder-new
      >
        <FolderPlus className="h-4 w-4" aria-hidden /> Catégorie
      </button>
      {photos.length > 0 && (
        <label className="flex min-h-10 min-w-0 basis-full items-center gap-2 rounded-btn border border-border bg-surface px-3 focus-within:border-accent sm:max-w-sm sm:flex-1 sm:basis-auto">
          <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden />
          <span className="sr-only">Rechercher une photo</span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            maxLength={100}
            placeholder="Rechercher une photo"
            className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
            data-library-recherche
          />
        </label>
      )}
      {!searching && allFolders.length > 5 && (
        <Select
          value=""
          onChange={(ev) => {
            const i = Number(ev.target.value);
            const card = document.querySelector<HTMLElement>(`[data-library-rang="${i}"]`);
            card?.scrollIntoView({ block: "start" });
            card?.focus({ preventScroll: true });
          }}
          aria-label="Aller à une catégorie"
          className="w-full sm:w-auto"
          data-library-aller
        >
          <option value="">Aller à une catégorie</option>
          {allFolders.map(
            (f, i) =>
              (f.folder !== "" || photos.some((p) => p.folder === "")) && (
                <option key={f.folder} value={i}>
                  {f.label} ({photos.filter((p) => p.folder === f.folder).length})
                </option>
              ),
          )}
        </Select>
      )}
    </div>
  );
}

/** Photos cochées : les déplacer, les supprimer ou tout décocher. */
export function BarreDeSelection({ e }: { e: Etat }) {
  const { setSelected, selected, pending, allFolders, setMoveTo, moveTo, hidden, run, withIds } = e;
  return (
    <div
      className="sticky bottom-[calc(var(--tabbar-h)+0.5rem)] z-20 lg:bottom-4 mx-auto flex w-fit max-w-full flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface px-4 py-3 shadow-float"
      data-library-bar
    >
      <span className="text-sm font-semibold">
        {selected.size} cochée{selected.size > 1 ? "s" : ""}
        {hidden > 0 && <span className="font-normal text-muted"> dont {hidden} hors recherche</span>}
      </span>
      <Select
        value={moveTo}
        onChange={(e) => setMoveTo(e.target.value)}
        aria-label="Catégorie de destination"
        className="h-9 w-auto"
        data-library-move-to
      >
        <FolderOptions folders={allFolders} />
      </Select>
      <button
        type="button"
        className={buttonClass("primary", "sm")}
        disabled={pending}
        onClick={() => run(moveLibraryPhotosAction, withIds({ folder: moveTo }), () => setSelected(new Set()))}
        data-library-move
      >
        <FolderInput className="h-4 w-4" aria-hidden /> Déplacer
      </button>
      <button
        type="button"
        className={small + " text-danger"}
        disabled={pending}
        onClick={() => {
          void askConfirm(
            `Supprimer ${selected.size} photo${selected.size > 1 ? "s" : ""} de la photothèque ? Les restaurants gardent leurs propres photos.`,
          ).then((ok) => {
            if (ok) run(deleteLibraryPhotosAction, withIds(), () => setSelected(new Set()));
          });
        }}
        data-library-delete
      >
        <Trash2 className="h-4 w-4" aria-hidden /> Supprimer
      </button>
      <button type="button" className={iconBtn} aria-label="Tout décocher" onClick={() => setSelected(new Set())}>
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
