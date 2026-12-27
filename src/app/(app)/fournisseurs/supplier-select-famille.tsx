"use client";
/** Fournisseurs cochés : fenêtre « Changer de famille ». */
import { X } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/primitives";
import { FamilyPicker } from "./family-picker";
import { fermerFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";
import { plural, type ChoixFournisseurs } from "./supplier-select-etat";

export function FenetreFamille({ c, families }: { c: ChoixFournisseurs; families: string[] }) {
  const { famDialog, famOpen, setFamOpen, selected, family, setFamily, pending, applyFamily } = c;
  return (
    <dialog
      ref={famDialog}
      onCancel={surAnnulation}
      aria-label="Changer de famille"
      onClose={() => setFamOpen(false)}
      data-supplier-family-dialog
      className="m-auto w-[min(440px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm"
    >
      {famOpen && (
        <>
          <div className="flex items-center justify-between border-b border-border px-6 py-4">
            <h2 className="text-lg font-bold">Changer de famille</h2>
            <button
              type="button"
              onClick={() => fermerFenetre(famDialog.current)}
              aria-label="Fermer"
              className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="space-y-2 px-6 py-5 text-sm">
            <p className="text-muted">
              {plural(selected.size, "fournisseur coché", "fournisseurs cochés")} : choisissez{" "}
              {selected.size > 1 ? "leur" : "sa"} famille.
            </p>
            <FamilyPicker
              id="bulk-family"
              options={families}
              onChange={setFamily}
              emptyLabel="Sans famille (retirer)"
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
            <button
              type="button"
              onClick={() => fermerFenetre(famDialog.current)}
              className={buttonClass("ghost", "sm")}
            >
              Annuler
            </button>
            <Button type="button" size="sm" disabled={pending} onClick={applyFamily} data-supplier-family-apply>
              {pending ? "Enregistrement…" : family ? `Ranger dans « ${family} »` : "Retirer la famille"}
            </Button>
          </div>
        </>
      )}
    </dialog>
  );
}
