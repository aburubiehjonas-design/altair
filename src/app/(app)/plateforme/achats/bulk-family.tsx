"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useActionState, useEffect, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { FolderInput, X } from "lucide-react";
import { IDLE } from "@/components/ui/action-form";
import { FamilySelect } from "@/components/ui/family-select";
import { setCatalogItemsFamilyAction } from "./actions";

export const BULK_FORM = "bulk-family";
const boxes = () => [...document.querySelectorAll<HTMLInputElement>(`input[form="${BULK_FORM}"][name="ids"]`)];

/**
 * Ranger plusieurs produits dans une même famille (v0.315) : les cases des produits appartiennent à ce formulaire
 * (attribut `form`) ; la barre apparaît en bas dès qu'un produit est coché.
 */
export function BulkFamily({ families }: { families: string[] }) {
  const [state, save, pending] = useActionState(sansCoupure(setCatalogItemsFamilyAction), IDLE);
  const [count, setCount] = useState(0);
  useEffect(() => {
    const update = () => setCount(boxes().filter((b) => b.checked).length);
    document.addEventListener("change", update);
    update();
    return () => document.removeEventListener("change", update);
  }, []);
  if (useChanged(state) && state.status === "success") setCount(0);
  useEffect(() => {
    if (state.status === "success") for (const b of boxes()) b.checked = false;
  }, [state]);
  const all = (on: boolean) => {
    for (const b of boxes()) b.checked = on;
    setCount(on ? boxes().length : 0);
  };
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm" data-bulk-select>
        <button type="button" onClick={() => all(true)} className="font-medium text-accent hover:underline">
          Tout cocher
        </button>
        {count > 0 && (
          <button
            type="button"
            onClick={() => all(false)}
            className="font-medium text-muted hover:text-fg hover:underline"
          >
            Tout décocher
          </button>
        )}
        {state.message && (
          <p
            role={state.status === "error" ? "alert" : "status"}
            className={state.status === "error" ? "text-danger" : "text-success"}
          >
            {state.message}
          </p>
        )}
      </div>
      <form
        id={BULK_FORM}
        action={save}
        className={`fixed inset-x-3 bottom-3 z-30 mx-auto ${count ? "flex" : "hidden"} max-w-3xl flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface p-3 shadow-float sm:inset-x-6`}
        data-bulk-family
      >
        <span className="text-sm font-semibold">
          <span className="num">{count}</span> produit{count > 1 ? "s" : ""} coché{count > 1 ? "s" : ""}
        </span>
        <div className="min-w-48 flex-1">
          <FamilySelect id="bulk-family-select" families={families} emptyLabel="Sans famille" />
        </div>
        <button
          type="submit"
          disabled={pending || count === 0}
          className="inline-flex h-10 items-center gap-1.5 rounded-btn bg-accent px-4 text-sm font-semibold text-white disabled:opacity-40"
        >
          <FolderInput className="h-4 w-4" aria-hidden />
          {pending ? "Rangement…" : "Ranger dans cette famille"}
        </button>
        <button
          type="button"
          onClick={() => all(false)}
          aria-label="Annuler la sélection"
          className="grid h-10 w-10 place-items-center rounded-btn text-muted hover:bg-surface-2 hover:text-fg"
        >
          <X className="h-4 w-4" />
        </button>
      </form>
    </>
  );
}
