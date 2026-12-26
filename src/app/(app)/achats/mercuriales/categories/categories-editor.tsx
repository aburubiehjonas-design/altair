"use client";
import { Plus } from "lucide-react";
import { ProductThumb } from "@/components/purchasing/module-header";
import { Alert } from "@/components/ui/primitives";
import { CarteCategorie } from "./categorie-carte";
import { useCategories, type Row } from "./categories-etat";

export function CategoriesEditor({
  rows,
  icons,
  suggestions = [],
  canDelete = true,
}: {
  rows: Row[];
  icons: readonly string[];
  suggestions?: { family: string; visual: string }[];
  /** Faux pour une personne limitée à un établissement : la catégorie sert à tous. */
  canDelete?: boolean;
}) {
  const c = useCategories(rows, canDelete);
  const { order, msg, pending, adding, setAdding, fileInput, add, addPreset, onFile } = c;

  return (
    <div aria-busy={pending} data-categories-editor>
      {msg && (
        <div className="mb-4">
          <Alert tone={msg.tone} title={msg.text} />
        </div>
      )}
      <form
        className="mb-4 flex max-w-md items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
        data-add-category
      >
        <input
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          maxLength={60}
          placeholder="Nouvelle catégorie (ex. Épicerie fine)"
          aria-label="Nom de la nouvelle catégorie"
          className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 text-sm"
        />
        <button
          type="submit"
          disabled={pending || !adding.trim()}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-accent px-3 text-sm font-semibold text-white disabled:opacity-50 touch-manipulation"
        >
          <Plus className="h-4 w-4" /> Ajouter
        </button>
      </form>
      {suggestions.length > 0 && (
        <div className="mb-5" data-category-suggestions>
          <p className="mb-2 text-xs font-medium text-muted">Catégories proposées : un clic pour l&apos;ajouter</p>
          {/* Au téléphone, une seule ligne qui défile : les catégories du restaurant restent en haut de l'écran. */}
          <div className="flex flex-wrap gap-2 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:pb-1">
            {suggestions.map((sg) => (
              <button
                key={sg.family}
                type="button"
                disabled={pending}
                onClick={() => addPreset(sg.family)}
                data-category-suggestion={sg.family}
                className="flex h-10 shrink-0 items-center gap-2 rounded-full border border-dashed border-border bg-surface pl-1.5 pr-3 text-meta font-semibold hover:border-accent disabled:opacity-50 touch-manipulation"
              >
                <ProductThumb src={sg.visual} size="sm" />
                <Plus className="h-3.5 w-3.5 text-muted" aria-hidden />
                {sg.family}
              </button>
            ))}
          </div>
        </div>
      )}
      <input
        ref={fileInput}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => onFile(e.target.files?.[0])}
      />
      <ol
        className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(min(12rem,100%),1fr))] sm:gap-3"
        aria-label="Catégories, de gauche à droite"
      >
        {order.map((r, i) => (
          <CarteCategorie key={r.family} c={c} r={r} i={i} icons={icons} canDelete={canDelete} />
        ))}
      </ol>
      <p className="mt-4 text-xs text-muted">
        Renommer une catégorie renomme aussi la famille de tous ses produits. Supprimer une catégorie déplace ses
        produits dans celle que vous choisissez : aucun produit n&apos;est perdu. Une catégorie vide apparaît dans
        Commander et Mercuriales dès qu&apos;un produit y est rangé. Une image importée est recadrée en carré et réduite
        à la taille d&apos;une icône.
      </p>
    </div>
  );
}
