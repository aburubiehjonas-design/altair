"use client";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, Trash2, X } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import type { SupplierDeletionPreview } from "@/lib/services/supplier-deletion";
import { deleteSuppliersAction, previewSupplierDeletionAction } from "./actions";

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`;

/**
 * Liste des fournisseurs à cocher (v0.354) : « Sélectionner », cocher un ou plusieurs fournisseurs, « Supprimer ».
 * Une fenêtre montre ce qui sera effacé (prix, numéros client…) et l'historique gardé, avant la suppression définitive.
 */
export function SupplierSelectList({ items, canManage }: { items: { id: string; name: string; card: ReactNode }[]; canManage: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<SupplierDeletionPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const all = items.length > 0 && items.every((x) => selected.has(x.id));

  const toggle = (id: string) => setSelected((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const stop = () => { setSelecting(false); setSelected(new Set()); setError(null); };
  const ask = () => start(async () => {
    setError(null); setDone(null);
    const r = await previewSupplierDeletionAction([...selected]);
    if (!r.ok) { setError(r.error); return; }
    setPreview(r.preview);
    dialog.current?.showModal();
  });
  const confirm = () => start(async () => {
    if (!preview) return;
    const r = await deleteSuppliersAction(preview.lines.map((l) => l.id), preview.totals.prices);
    if (!r.ok) { setError(r.error); dialog.current?.close(); return; }
    dialog.current?.close();
    setDone(`${plural(r.deleted + r.keptAsName, "fournisseur supprimé", "fournisseurs supprimés")}.`);
    setPreview(null); stop(); router.refresh();
  });

  return (
    <>
      {canManage && items.length > 0 && (
        <div className="mb-3 flex min-h-8 items-center justify-end gap-3 text-sm">
          {done && <p role="status" className="mr-auto text-success">{done}</p>}
          {selecting
            ? <button type="button" onClick={() => setSelected(all ? new Set() : new Set(items.map((x) => x.id)))} className="text-muted hover:text-fg" data-supplier-select-all>{all ? "Tout décocher" : "Tout cocher"}</button>
            : <button type="button" onClick={() => { setSelecting(true); setDone(null); }} className="text-muted hover:text-fg" data-supplier-select-start>Sélectionner</button>}
        </div>
      )}
      <ul className={cn("grid gap-3 sm:grid-cols-2 xl:grid-cols-3", selecting && "pb-24")} data-supplier-panel>
        {items.map((x) => {
          const on = selected.has(x.id);
          return (
            <li key={x.id} className="relative">
              {x.card}
              {selecting && (
                <button type="button" role="checkbox" aria-checked={on} aria-label={`Cocher ${x.name}`} onClick={() => toggle(x.id)} data-supplier-check={x.name}
                  className={cn("absolute inset-0 rounded-2xl border-2 text-left touch-manipulation", on ? "border-danger bg-danger/5" : "border-transparent hover:bg-fg/[0.02]")}>
                  <span className={cn("absolute right-3 top-3 grid h-6 w-6 place-items-center rounded-full border-2", on ? "border-danger bg-danger text-white" : "border-border-strong bg-surface")}>
                    {on && <Check className="h-3.5 w-3.5" aria-hidden />}
                  </span>
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {selecting && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 py-3 shadow-float backdrop-blur" data-supplier-select-bar>
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3">
            <p className="text-sm font-medium">{selected.size ? plural(selected.size, "fournisseur coché", "fournisseurs cochés") : "Cochez les fournisseurs à supprimer"}</p>
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
            <div className="ml-auto flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={stop}>Annuler</Button>
              <Button type="button" variant="danger" size="sm" disabled={!selected.size || pending} onClick={ask} data-supplier-delete>
                <Trash2 className="h-4 w-4" aria-hidden /> {pending && !preview ? "Vérification…" : "Supprimer"}
              </Button>
            </div>
          </div>
        </div>
      )}

      <dialog ref={dialog} aria-label="Supprimer des fournisseurs" onClose={() => setPreview(null)} data-supplier-delete-dialog
        className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm">
        {preview && (
          <>
            <div className="flex items-center justify-between border-b border-border px-6 py-5">
              <h2 className="text-xl font-bold">Supprimer {plural(preview.totals.suppliers, "fournisseur", "fournisseurs")} ?</h2>
              <button type="button" onClick={() => dialog.current?.close()} aria-label="Fermer" className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2"><X className="h-5 w-5" /></button>
            </div>
            <div className="max-h-[65vh] space-y-5 overflow-y-auto px-6 py-5 text-sm">
              <section>
                <p className="mb-2 font-semibold">Sera effacé</p>
                <ul className="space-y-1 text-fg/90" data-supplier-delete-totals>
                  <li>{plural(preview.totals.prices, "prix de mercuriale", "prix de mercuriale")}{preview.totals.priceHistory > 0 && ` et ${plural(preview.totals.priceHistory, "ligne", "lignes")} d'historique de prix`}</li>
                  {preview.totals.customerRefs > 0 && <li>{plural(preview.totals.customerRefs, "numéro client", "numéros client")}</li>}
                  {preview.totals.templates > 0 && <li>{plural(preview.totals.templates, "commande type", "commandes types")}</li>}
                  {preview.totals.logos > 0 && <li>{plural(preview.totals.logos, "logo", "logos")}</li>}
                  <li>Le planning de livraison, le franco et les coordonnées</li>
                </ul>
              </section>
              {preview.totals.history > 0 && (
                <section className="rounded-2xl bg-surface-2 px-4 py-3">
                  <p className="font-semibold">Gardé pour l&apos;historique</p>
                  <p className="mt-1 text-muted">{plural(preview.totals.history, "commande, réception ou facture passée reste", "commandes, réceptions ou factures passées restent")} (comptabilité et HACCP), avec le nom du fournisseur.</p>
                </section>
              )}
              <ul className="divide-y divide-border rounded-2xl border border-border" data-supplier-delete-lines>
                {preview.lines.map((l) => (
                  <li key={l.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
                    <span className="font-medium">{l.name}</span>
                    <span className="shrink-0 text-xs text-muted">{plural(l.prices, "prix", "prix")}{l.history > 0 && ` · ${plural(l.history, "pièce gardée", "pièces gardées")}`}</span>
                  </li>
                ))}
              </ul>
              <p className="font-medium text-danger">C&apos;est définitif : rien ne pourra être restauré. Les produits restent dans vos fiches techniques et inventaires.</p>
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
              <button type="button" onClick={() => dialog.current?.close()} className={buttonClass("ghost", "sm")}>Annuler</button>
              <Button type="button" variant="danger" size="sm" disabled={pending} onClick={confirm} data-supplier-delete-confirm>
                {pending ? "Suppression…" : "Supprimer définitivement"}
              </Button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
