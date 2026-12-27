"use client";
/** Catégories de produits : une catégorie, ses boutons et ses panneaux. */
import { deNom } from "@/lib/format/lieu";
import { Check, ChevronLeft, ChevronRight, ImagePlus, Pencil, RotateCcw, Trash2, X } from "lucide-react";
import { ProductThumb } from "@/components/purchasing/module-header";
import { IconPicker } from "@/components/ui/icon-picker";
import { NO_FAMILY } from "@/lib/purchasing/family-settings";
import type { Categories, Row } from "./categories-etat";

export function CarteCategorie({
  c,
  r,
  i,
  icons,
  canDelete,
}: {
  c: Categories;
  r: Row;
  i: number;
  icons: readonly string[];
  canDelete: boolean;
}) {
  const { order, editing, pending, removing, move } = c;
  return (
    <li
      className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-surface py-2 shadow-xs sm:p-3"
      data-category={r.family}
    >
      {/* À 320 px la case fait 138 px : les flèches se resserrent au lieu de sortir de leur case (C11-114). */}
      <div className="flex w-full items-center justify-between [&_button]:min-w-0!">
        <button
          type="button"
          onClick={() => move(i, -1)}
          disabled={pending || i === 0}
          aria-label={`Déplacer ${r.family} à gauche`}
          className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 touch-manipulation"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <ProductThumb src={r.visual} size="md" />
        <button
          type="button"
          onClick={() => move(i, 1)}
          disabled={pending || i === order.length - 1}
          aria-label={`Déplacer ${r.family} à droite`}
          className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 touch-manipulation"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>
      {editing === r.family ? (
        <Renommer c={c} r={r} />
      ) : (
        <p className="w-full truncate text-center text-sm font-semibold" title={r.family}>
          {r.family} <span className="num text-xs font-normal text-muted">{r.count}</span>
        </p>
      )}
      {/* Au doigt un bouton fait 44 px : quatre ne tenaient pas, la corbeille passait seule dessous (C03-267). */}
      <Boutons c={c} r={r} icons={icons} canDelete={canDelete} />
      {removing === r.family && <Supprimer c={c} r={r} i={i} />}
    </li>
  );
}

/** Nouveau nom. */
function Renommer({ c, r }: { c: Categories; r: Row }) {
  const { setEditing, name, setName, rename } = c;
  return (
    <form
      className="flex w-full flex-wrap items-center justify-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        rename(r.family);
      }}
    >
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={60}
        aria-label={`Nouveau nom ${deNom(r.family)}`}
        onKeyDown={(e) => {
          if (e.key === "Escape") setEditing(null);
        }}
        className="h-9 min-w-0 basis-full rounded-lg border border-border bg-surface px-2 text-sm"
      />
      <button
        type="submit"
        aria-label="Enregistrer le nom"
        className="grid h-9 w-9 place-items-center rounded-lg bg-accent text-white"
      >
        <Check className="h-4 w-4" />
      </button>
      <button
        type="button"
        aria-label="Annuler"
        onClick={() => setEditing(null)}
        className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-surface-2"
      >
        <X className="h-4 w-4" />
      </button>
    </form>
  );
}

/** Renommer, changer l'icône, importer une image, supprimer. */
function Boutons({ c, r, icons, canDelete }: { c: Categories; r: Row; icons: readonly string[]; canDelete: boolean }) {
  const { setEditing, setName, pending, askRemove, pickImage, setIcon } = c;
  return (
    <div
      className={
        r.custom
          ? "flex flex-wrap items-center justify-center"
          : "grid w-full grid-cols-4 items-center justify-items-center sm:flex sm:w-auto sm:justify-center [&_button]:min-w-0!"
      }
    >
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          setName(r.family);
          setEditing(r.family);
        }}
        aria-label={`Renommer ${r.family}`}
        title="Renommer"
        className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg touch-manipulation"
      >
        <Pencil className="h-4 w-4" />
      </button>
      <div className="[&_button[aria-expanded]]:h-10 [&_button[aria-expanded]]:w-10 [&_button[aria-expanded]_img]:h-6 [&_button[aria-expanded]_img]:w-6">
        <IconPicker
          icons={icons}
          value={r.icon}
          label={`Changer l'icône ${deNom(r.family)}`}
          disabled={pending}
          onChange={(icon) => setIcon(r.family, icon)}
        />
      </div>
      <button
        type="button"
        disabled={pending}
        onClick={() => pickImage(r.family)}
        aria-label={`Importer une image pour ${r.family}`}
        title="Importer une image"
        className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg touch-manipulation"
        data-import-image
      >
        <ImagePlus className="h-4 w-4" />
      </button>
      {r.custom && (
        <button
          type="button"
          disabled={pending}
          onClick={() => setIcon(r.family, "")}
          aria-label={`Revenir à l'icône automatique pour ${r.family}`}
          title="Icône automatique"
          className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg touch-manipulation"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      )}
      {canDelete && (
        <button
          type="button"
          disabled={pending}
          onClick={() => askRemove(r)}
          aria-label={`Supprimer ${r.family}`}
          title="Supprimer"
          className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-danger/10 hover:text-danger touch-manipulation"
          data-delete-category
        >
          <Trash2 className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

/** Suppression : où vont les produits. */
function Supprimer({ c, r, i }: { c: Categories; r: Row; i: number }) {
  const { order, setRemoving, target, setTarget, remove } = c;
  return (
    <form
      className="w-full space-y-2 rounded-xl border border-danger/30 bg-danger/5 p-2 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        remove(r.family);
      }}
      data-delete-panel
    >
      {r.count > 0 ? (
        <>
          <label htmlFor={`move-${i}`} className="block font-medium">
            Déplacer {r.count === 1 ? "son produit" : `ses ${r.count} produits`} vers :
          </label>
          <select
            id={`move-${i}`}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            required
            className="h-10 w-full rounded-lg border border-border bg-surface px-2 text-sm"
          >
            <option value="" disabled>
              Choisir une catégorie
            </option>
            {order
              .filter((o) => o.family !== r.family)
              .map((o) => (
                <option key={o.family} value={o.family}>
                  {o.family}
                </option>
              ))}
            <option value={NO_FAMILY}>{NO_FAMILY} (sans catégorie)</option>
          </select>
        </>
      ) : (
        <p>Catégorie vide : aucun produit à déplacer.</p>
      )}
      <div className="flex gap-1">
        <button
          type="submit"
          disabled={!target}
          className="h-9 flex-1 rounded-lg bg-danger px-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          Supprimer
        </button>
        <button
          type="button"
          onClick={() => setRemoving(null)}
          className="h-9 rounded-lg px-2 text-sm text-muted hover:bg-surface-2"
        >
          Annuler
        </button>
      </div>
    </form>
  );
}
