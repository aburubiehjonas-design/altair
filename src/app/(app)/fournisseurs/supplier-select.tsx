"use client";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Shapes, Trash2, X } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import type { SupplierDeletionPreview } from "@/lib/services/purchasing/supplier-deletion";
import { deleteSuppliersAction, previewSupplierDeletionAction, setSuppliersFamilyAction } from "./actions";
import { FamilyPicker } from "./family-picker";
import { envoiSansCoupure, GESTE_COUPURE } from "@/lib/web/coupure-reseau";
import { fermerFenetre, ouvrirFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`;

/**
 * Liste des fournisseurs à cocher (v0.354) : « Sélectionner », cocher un ou plusieurs fournisseurs, « Supprimer ».
 * Une fenêtre montre ce qui sera effacé (prix, numéros client…) et l'historique gardé, avant la suppression définitive.
 * v0.362 : liste rangée par famille (sections repliables) et « Changer de famille » sur les fournisseurs cochés.
 */
type Item = { id: string; name: string; card: ReactNode };
export function SupplierSelectList({
  groups,
  canManage,
  families,
}: {
  groups: { family: string; items: Item[] }[];
  canManage: boolean;
  families: string[];
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const famDialog = useRef<HTMLDialogElement>(null);
  const items = groups.flatMap((g) => g.items);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<SupplierDeletionPreview | null>(null);
  const [family, setFamily] = useState("");
  const [famOpen, setFamOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const all = items.length > 0 && items.every((x) => selected.has(x.id));

  const toggle = (id: string) =>
    setSelected((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const stop = () => {
    setSelecting(false);
    setSelected(new Set());
    setError(null);
  };
  const ask = () =>
    start(async () => {
      setError(null);
      setDone(null);
      const r = await envoiSansCoupure(previewSupplierDeletionAction([...selected]), {
        ok: false as const,
        error: GESTE_COUPURE,
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setPreview(r.preview);
      ouvrirFenetre(dialog.current);
    });
  const confirm = () =>
    start(async () => {
      if (!preview) return;
      const r = await envoiSansCoupure(
        deleteSuppliersAction(
          preview.lines.map((l) => l.id),
          preview.totals.prices,
        ),
        { ok: false as const, error: GESTE_COUPURE },
      );
      if (!r.ok) {
        setError(r.error);
        dialog.current?.close();
        return;
      }
      dialog.current?.close();
      setDone(`${plural(r.deleted + r.keptAsName, "fournisseur supprimé", "fournisseurs supprimés")}.`);
      setPreview(null);
      stop();
      router.refresh();
    });
  const openFamily = () => {
    setError(null);
    setDone(null);
    setFamily("");
    setFamOpen(true);
    ouvrirFenetre(famDialog.current);
  };
  const applyFamily = () =>
    start(async () => {
      const r = await envoiSansCoupure(setSuppliersFamilyAction([...selected], family), {
        ok: false as const,
        error: GESTE_COUPURE,
      });
      if (!r.ok) {
        setError(r.error);
        famDialog.current?.close();
        return;
      }
      famDialog.current?.close();
      setDone(
        `${plural(r.updated, "fournisseur rangé", "fournisseurs rangés")} ${r.family ? `dans « ${r.family} »` : "sans famille"}.`,
      );
      stop();
      router.refresh();
    });

  return (
    <>
      {canManage && items.length > 0 && (
        <div className="flex min-h-8 items-center sm:mb-3 justify-end gap-3 text-sm">
          {done && (
            <p role="status" className="mr-auto text-success">
              {done}
            </p>
          )}
          {selecting ? (
            <button
              type="button"
              onClick={() => setSelected(all ? new Set() : new Set(items.map((x) => x.id)))}
              className="text-muted hover:text-fg"
              data-supplier-select-all
            >
              {all ? "Tout décocher" : "Tout cocher"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSelecting(true);
                setDone(null);
              }}
              className="text-muted hover:text-fg"
              data-supplier-select-start
            >
              Sélectionner
            </button>
          )}
        </div>
      )}
      <div className={cn("space-y-3", selecting && "pb-24")} data-supplier-panel>
        {groups.map((g) => {
          const n = g.items.filter((x) => selected.has(x.id)).length;
          return (
            <details key={g.family} open className="group" data-supplier-family={g.family}>
              <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1.5 text-xs font-semibold uppercase tracking-wider text-muted [&::-webkit-details-marker]:hidden">
                <ChevronDown
                  className="h-4 w-4 text-muted transition-transform group-[:not([open])]:-rotate-90"
                  aria-hidden
                />
                <span>{g.family}</span>
                <span className="font-normal text-muted">{g.items.length}</span>
                {selecting && (
                  <button
                    type="button"
                    className="ml-auto text-xs font-normal normal-case tracking-normal text-muted hover:text-fg"
                    onClick={(e) => {
                      e.preventDefault();
                      setSelected((cur) => {
                        const s2 = new Set(cur);
                        const allOn = n === g.items.length;
                        for (const x of g.items) {
                          if (allOn) s2.delete(x.id);
                          else s2.add(x.id);
                        }
                        return s2;
                      });
                    }}
                  >
                    {n === g.items.length ? "Décocher la famille" : "Cocher la famille"}
                  </button>
                )}
              </summary>
              <ul className="grid gap-2 pb-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {g.items.map((x) => {
                  const on = selected.has(x.id);
                  return (
                    <li key={x.id} className="relative">
                      {x.card}
                      {selecting && (
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={on}
                          aria-label={`Cocher ${x.name}`}
                          onClick={() => toggle(x.id)}
                          data-supplier-check={x.name}
                          className={cn(
                            "absolute inset-0 rounded-xl border-2 text-left touch-manipulation",
                            on ? "border-accent bg-accent/5" : "border-transparent hover:bg-fg/2",
                          )}
                        >
                          <span
                            className={cn(
                              "absolute right-2.5 top-2.5 grid h-5 w-5 place-items-center rounded-full border-2",
                              on ? "border-accent bg-accent text-white" : "border-border-strong bg-surface",
                            )}
                          >
                            {on && <Check className="h-3 w-3" aria-hidden />}
                          </span>
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </details>
          );
        })}
      </div>

      {selecting && (
        <div
          className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 py-3 shadow-float backdrop-blur"
          data-supplier-select-bar
        >
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3">
            <p className="text-sm font-medium">
              {selected.size
                ? plural(selected.size, "fournisseur coché", "fournisseurs cochés")
                : "Cochez des fournisseurs"}
            </p>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <div className="ml-auto flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={stop}>
                Annuler
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!selected.size || pending}
                onClick={openFamily}
                data-supplier-family-change
              >
                <Shapes className="h-4 w-4" aria-hidden /> Changer de famille
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={!selected.size || pending}
                onClick={ask}
                data-supplier-delete
              >
                <Trash2 className="h-4 w-4" aria-hidden /> {pending && !preview ? "Vérification…" : "Supprimer"}
              </Button>
            </div>
          </div>
        </div>
      )}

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
                {plural(selected.size, "fournisseur coché", "fournisseurs cochés")} : choisissez leur famille.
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

      <dialog
        ref={dialog}
        onCancel={surAnnulation}
        aria-label="Supprimer des fournisseurs"
        onClose={() => setPreview(null)}
        data-supplier-delete-dialog
        className="m-auto w-[min(560px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm"
      >
        {preview && (
          <>
            <div className="flex items-center justify-between border-b border-border px-6 py-5">
              <h2 className="text-xl font-bold">
                Supprimer {plural(preview.totals.suppliers, "fournisseur", "fournisseurs")} ?
              </h2>
              <button
                type="button"
                onClick={() => fermerFenetre(dialog.current)}
                aria-label="Fermer"
                className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="max-h-[65vh] space-y-5 overflow-y-auto px-6 py-5 text-sm">
              <section>
                <p className="mb-2 font-semibold">Sera effacé</p>
                <ul className="space-y-1 text-fg" data-supplier-delete-totals>
                  <li>
                    {plural(preview.totals.prices, "prix de mercuriale", "prix de mercuriale")}
                    {preview.totals.priceHistory > 0 &&
                      ` et ${plural(preview.totals.priceHistory, "ligne", "lignes")} d'historique de prix`}
                  </li>
                  {preview.totals.customerRefs > 0 && (
                    <li>{plural(preview.totals.customerRefs, "numéro client", "numéros client")}</li>
                  )}
                  {preview.totals.templates > 0 && (
                    <li>{plural(preview.totals.templates, "commande type", "commandes types")}</li>
                  )}
                  {preview.totals.logos > 0 && <li>{plural(preview.totals.logos, "logo", "logos")}</li>}
                  <li>Le planning de livraison, le franco et les coordonnées</li>
                </ul>
              </section>
              {preview.totals.history > 0 && (
                <section className="rounded-2xl bg-surface-2 px-4 py-3">
                  <p className="font-semibold">Gardé pour l&apos;historique</p>
                  <p className="mt-1 text-muted">
                    {plural(
                      preview.totals.history,
                      "commande, réception ou facture passée reste",
                      "commandes, réceptions ou factures passées restent",
                    )}{" "}
                    (comptabilité et HACCP), avec le nom du fournisseur.
                  </p>
                </section>
              )}
              <ul className="divide-y divide-border rounded-2xl border border-border" data-supplier-delete-lines>
                {preview.lines.map((l) => (
                  <li key={l.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
                    <span className="font-medium">{l.name}</span>
                    <span className="shrink-0 text-xs text-muted">
                      {plural(l.prices, "prix", "prix")}
                      {l.history > 0 && ` · ${plural(l.history, "pièce gardée", "pièces gardées")}`}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="font-medium text-danger">
                C&apos;est définitif : rien ne pourra être restauré. Les produits restent dans vos fiches techniques et
                inventaires.
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
              <button
                type="button"
                onClick={() => fermerFenetre(dialog.current)}
                className={buttonClass("ghost", "sm")}
              >
                Annuler
              </button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={pending}
                onClick={confirm}
                data-supplier-delete-confirm
              >
                {pending ? "Suppression…" : "Supprimer définitivement"}
              </Button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
