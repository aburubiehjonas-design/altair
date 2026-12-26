"use client";
import { createContext, useContext, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, Eye, EyeOff, ListChecks, Percent, Shapes, Tag, Trash2, X } from "lucide-react";
import { Button, Select, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { bulkOffersAction } from "@/app/(app)/achats/mercuriales/actions";
import { envoiSansCoupure, GESTE_COUPURE } from "@/lib/web/coupure-reseau";
import { fermerFenetre, ouvrirFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";

/**
 * Références fournisseurs à cocher (v0.425, demande du porteur du 13/12/2026) : « Sélectionner », cocher des lignes
 * (ou tout cocher, sur la page ou sur toutes les pages du filtre), puis une barre d'actions en bas : masquer ou afficher
 * dans Commandes, changer de catégorie, changer de type, supprimer (avec confirmation).
 */
type Ctx = {
  selecting: boolean;
  selected: Set<string>;
  toggle: (id: string) => void;
  setMany: (ids: string[], on: boolean) => void;
  pageIds: string[];
};
const SelectionContext = createContext<Ctx | null>(null);
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`;
type Dialog = "family" | "category" | "vat" | "delete" | null;
const TITLES = { family: "Changer de catégorie", category: "Changer de type", vat: "Mettre la TVA" } as const;

export function OfferBulkSelection({
  pageIds,
  allIds,
  families,
  categories,
  canHide,
  canRemove,
  canClassify,
  vatOptions = [],
  children,
}: {
  pageIds: string[];
  allIds: string[];
  families: string[];
  categories: { code: string; label: string }[];
  canHide: boolean;
  canRemove: boolean;
  canClassify: boolean;
  /** Taux proposés ; vide : la personne ne peut pas changer la TVA. */
  vatOptions?: { value: string; label: string }[];
  children: ReactNode;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Dialog>(null);
  const [family, setFamily] = useState("");
  const [category, setCategory] = useState(categories[0]?.code ?? "");
  const [vat, setVat] = useState("0.055");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const toggle = (id: string) =>
    setSelected((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const setMany = (ids: string[], on: boolean) =>
    setSelected((cur) => {
      const n = new Set(cur);
      for (const id of ids) {
        if (on) n.add(id);
        else n.delete(id);
      }
      return n;
    });
  const stop = () => {
    setSelecting(false);
    setSelected(new Set());
    setError(null);
  };
  const pageAll = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const everything = allIds.length > pageIds.length && allIds.every((id) => selected.has(id));

  const show = (d: Dialog) => {
    setError(null);
    setDone(null);
    setOpen(d);
    if (d === "family") setFamily("");
    ouvrirFenetre(dialog.current);
  };
  const run = (kind: "hide" | "show" | "delete" | "family" | "category" | "vat", value?: string) =>
    start(async () => {
      setError(null);
      setDone(null);
      const r = await envoiSansCoupure(bulkOffersAction([...selected], kind, value), {
        ok: false as const,
        error: GESTE_COUPURE,
      });
      dialog.current?.close();
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setDone(r.message);
      stop();
      router.refresh();
    });
  const n = selected.size;

  return (
    <SelectionContext.Provider value={{ selecting, selected, toggle, setMany, pageIds }}>
      <div className="mb-3 flex min-h-8 flex-wrap items-center justify-end gap-x-4 gap-y-1 text-sm" data-offer-bulk>
        {done && (
          <p role="status" className="mr-auto text-success" data-offer-bulk-done>
            {done}
          </p>
        )}
        {selecting ? (
          <>
            <button
              type="button"
              onClick={() => setMany(pageIds, !pageAll)}
              className="font-medium text-accent hover:underline"
              data-offer-select-page
            >
              {pageAll ? "Tout décocher" : "Tout cocher"}
            </button>
            {allIds.length > pageIds.length && (
              <button
                type="button"
                onClick={() => (everything ? setSelected(new Set()) : setMany(allIds, true))}
                className="font-medium text-muted hover:text-fg hover:underline"
                data-offer-select-all
              >
                {everything
                  ? "Tout décocher (toutes les pages)"
                  : `Cocher les ${allIds.length.toLocaleString("fr-FR")} références (toutes les pages)`}
              </button>
            )}
          </>
        ) : (
          <button
            type="button"
            onClick={() => {
              setSelecting(true);
              setDone(null);
            }}
            className={buttonClass("secondary", "sm") + " h-10"}
            data-offer-select-start
          >
            <ListChecks className="h-4 w-4" aria-hidden /> Sélectionner
          </button>
        )}
      </div>
      <div className={cn(selecting && "pb-28")}>{children}</div>

      {selecting && (
        <div
          className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-4 py-3 shadow-float backdrop-blur"
          data-offer-bulk-bar
        >
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2">
            <p className="mr-2 text-sm font-semibold" aria-live="polite">
              {n ? plural(n, "référence cochée", "références cochées") : "Cochez des références"}
            </p>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={stop}>
                Annuler
              </Button>
              {canHide && (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!n || pending}
                    onClick={() => run("hide")}
                    data-offer-bulk-hide
                  >
                    <EyeOff className="h-4 w-4" aria-hidden /> Masquer
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!n || pending}
                    onClick={() => run("show")}
                    data-offer-bulk-show
                  >
                    <Eye className="h-4 w-4" aria-hidden /> Afficher
                  </Button>
                </>
              )}
              {canClassify && (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!n || pending}
                    onClick={() => show("family")}
                    data-offer-bulk-family
                  >
                    <Shapes className="h-4 w-4" aria-hidden /> Catégorie
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!n || pending}
                    onClick={() => show("category")}
                    data-offer-bulk-category
                  >
                    <Tag className="h-4 w-4" aria-hidden /> Type
                  </Button>
                </>
              )}
              {vatOptions.length > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!n || pending}
                  onClick={() => show("vat")}
                  data-offer-bulk-vat
                >
                  <Percent className="h-4 w-4" aria-hidden /> TVA
                </Button>
              )}
              {canRemove && (
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={!n || pending}
                  onClick={() => show("delete")}
                  data-offer-bulk-delete
                >
                  <Trash2 className="h-4 w-4" aria-hidden /> Supprimer
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      <dialog
        ref={dialog}
        onCancel={surAnnulation}
        aria-label={open === "delete" ? "Supprimer des références" : TITLES[open ?? "category"]}
        onClose={() => setOpen(null)}
        data-offer-bulk-dialog={open ?? ""}
        className="m-auto w-[min(460px,calc(100vw-2rem))] rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm"
      >
        {open && (
          <>
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <h2 className="text-lg font-bold">
                {open === "delete" ? `Supprimer ${plural(n, "référence", "références")} ?` : TITLES[open]}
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
            <div className="space-y-3 px-6 py-5 text-sm">
              {open === "delete" && (
                <>
                  <p>Elles ne seront plus proposées chez ces fournisseurs dans Commandes.</p>
                  <p className="text-muted">
                    Les produits restent dans vos fiches techniques et inventaires ; les commandes, réceptions et
                    factures passées restent intactes.
                  </p>
                </>
              )}
              {open === "family" && (
                <>
                  <p className="text-muted">
                    {plural(n, "référence cochée", "références cochées")} : leurs produits passent dans la catégorie
                    choisie (les pastilles en haut de Mercuriales et de Commander).
                  </p>
                  <Select
                    aria-label="Catégorie"
                    value={family}
                    onChange={(e) => setFamily(e.target.value)}
                    data-offer-bulk-family-select
                  >
                    <option value="">Sans catégorie (Autres)</option>
                    {families.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </Select>
                  <p className="text-xs text-muted">
                    Une catégorie manque ? Créez-la d&apos;abord avec le bouton « Catégories ».
                  </p>
                </>
              )}
              {open === "category" && (
                <>
                  <p className="text-muted">
                    {plural(n, "référence cochée", "références cochées")} : type de leurs produits, qui range
                    l&apos;inventaire (liquide, solide alimentaire, non alimentaire).
                  </p>
                  <Select
                    aria-label="Type de produit"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    data-offer-bulk-category-select
                  >
                    {categories.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                </>
              )}
              {open === "vat" && (
                <>
                  <p className="text-muted">
                    {plural(n, "référence cochée", "références cochées")} : ce taux remplace celui de leurs produits.
                  </p>
                  <Select
                    aria-label="Taux de TVA"
                    value={vat}
                    onChange={(e) => setVat(e.target.value)}
                    data-offer-bulk-vat-select
                  >
                    {vatOptions.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                </>
              )}
              {open !== "delete" && (
                <p className="text-xs text-muted">Toutes les références d&apos;un même produit suivent.</p>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
              <button
                type="button"
                onClick={() => fermerFenetre(dialog.current)}
                className={buttonClass("ghost", "sm")}
              >
                Annuler
              </button>
              {open === "delete" ? (
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={pending}
                  onClick={() => run("delete")}
                  data-offer-bulk-confirm
                >
                  {pending ? "Suppression…" : "Supprimer"}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={pending}
                  onClick={() => run(open, { family, category, vat }[open])}
                  data-offer-bulk-confirm
                >
                  {pending ? "Enregistrement…" : "Appliquer"}
                </Button>
              )}
            </div>
          </>
        )}
      </dialog>
    </SelectionContext.Provider>
  );
}

/** Case d'une ligne : une cellule de plus, seulement en mode « Sélectionner ». */
export function OfferCheckCell({ id, label }: { id: string; label: string }) {
  const c = useContext(SelectionContext);
  if (!c?.selecting) return null;
  const on = c.selected.has(id);
  return (
    <td className="w-12 py-3 pl-4">
      <button
        type="button"
        role="checkbox"
        aria-checked={on}
        aria-label={`Cocher ${label}`}
        onClick={() => c.toggle(id)}
        data-offer-check={id}
        className={cn(
          "grid h-6 w-6 place-items-center rounded-md border-2 touch-manipulation",
          on ? "border-accent bg-accent text-white" : "border-border-strong bg-surface hover:border-accent",
        )}
      >
        {on && <Check className="h-3.5 w-3.5" aria-hidden />}
      </button>
    </td>
  );
}

/** En-tête de la colonne des cases : coche ou décoche toute la page. */
export function OfferCheckHead() {
  const c = useContext(SelectionContext);
  if (!c?.selecting) return null;
  const all = c.pageIds.length > 0 && c.pageIds.every((id) => c.selected.has(id));
  return (
    <th className="w-12 py-3 pl-4">
      <button
        type="button"
        role="checkbox"
        aria-checked={all}
        aria-label={all ? "Tout décocher" : "Tout cocher"}
        onClick={() => c.setMany(c.pageIds, !all)}
        className={cn(
          "grid h-6 w-6 place-items-center rounded-md border-2",
          all ? "border-accent bg-accent text-white" : "border-border-strong bg-surface hover:border-accent",
        )}
      >
        {all && <Check className="h-3.5 w-3.5" aria-hidden />}
      </button>
    </th>
  );
}
