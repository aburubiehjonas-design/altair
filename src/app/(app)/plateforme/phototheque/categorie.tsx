"use client";
import { Img } from "@/components/ui/img";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { iconBtn, small, type ManagedFolder, type MissingRow } from "./commun";
import type { Etat } from "./etat";

/** Une catégorie et ses photos ; repliée au-delà des premières. */
export function Categorie({ e, f }: { e: Etat; f: ManagedFolder }) {
  const { selected, shown, first, setOpen, unfolded, unfold, setMsg, toggle, allFolders } = e;
  const list = shown.filter((p) => p.folder === f.folder);
  const allOn = list.length > 0 && list.every((p) => selected.has(p.id));
  const full = unfolded.has(f.folder) || list.length <= first;
  // Une photo cochée reste toujours visible, même catégorie repliée.
  const visible = full ? list : list.filter((p, i) => i < first || selected.has(p.id));
  return (
    <Card
      className="mb-4 scroll-mt-20 outline-none"
      tabIndex={-1}
      data-library-folder={f.folder}
      data-library-rang={allFolders.indexOf(f)}
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {list.length > 0 && (
          <label className="-m-2 grid h-8 w-8 cursor-pointer place-items-center pointer-coarse:h-11 pointer-coarse:w-11">
            <input
              type="checkbox"
              checked={allOn}
              onChange={(e) => {
                // On voit tout ce qu'on coche.
                if (e.target.checked) unfold(f.folder, true);
                toggle(
                  list.map((p) => p.id),
                  e.target.checked,
                );
              }}
              aria-label={`Tout cocher : ${f.label}`}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>
        )}
        <h2 className="text-lead font-semibold">{f.label}</h2>
        <span className="text-xs text-muted">
          {list.length} photo{list.length > 1 ? "s" : ""}
        </span>
        {f.folder !== "" && (
          <span className="ml-auto flex gap-1">
            <button
              type="button"
              className={iconBtn}
              aria-label={`Renommer ${f.label}`}
              onClick={() => {
                setMsg(null);
                setOpen({ kind: "folder-rename", folder: f });
              }}
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              type="button"
              className={iconBtn}
              aria-label={`Supprimer ${f.label}`}
              onClick={() => {
                setMsg(null);
                setOpen({ kind: "folder-delete", folder: f });
              }}
              data-library-folder-delete={f.folder}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </span>
        )}
      </div>
      {!list.length ? (
        <p className="text-sm text-muted">
          Catégorie vide : cochez des photos puis « Déplacer », ou ajoutez un produit.
        </p>
      ) : (
        <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-8">
          {visible.map((p) => (
            <li key={p.id} className="relative" data-library-photo={p.name}>
              <button
                type="button"
                onClick={() => {
                  setMsg(null);
                  setOpen({ kind: "photo", photo: p });
                }}
                className="block w-full text-left"
                aria-label={`Modifier ${p.name}`}
              >
                <Img
                  src={`/produits/phototheque/${p.id}`}
                  alt=""
                  loading="lazy"
                  className={`aspect-square w-full rounded-xl border bg-white object-cover ${selected.has(p.id) ? "border-accent ring-2 ring-accent" : "border-border"}`}
                />
                <span className="mt-1 line-clamp-2 break-words text-xs" title={p.name}>
                  {p.name}
                </span>
                {p.aliases.length > 0 && (
                  <span className="block truncate text-xs text-muted" title={p.aliases.join(", ")}>
                    + {p.aliases.length} autre{p.aliases.length > 1 ? "s" : ""} nom
                    {p.aliases.length > 1 ? "s" : ""}
                  </span>
                )}
              </button>
              <label className="absolute left-1 top-1 grid h-8 w-8 cursor-pointer pointer-coarse:h-11 pointer-coarse:w-11 place-items-center rounded-full bg-white/90 shadow-xs">
                <input
                  type="checkbox"
                  checked={selected.has(p.id)}
                  onChange={(e) => toggle([p.id], e.target.checked)}
                  aria-label={`Cocher ${p.name}`}
                  className="h-4 w-4 accent-[var(--accent)]"
                  data-library-check
                />
              </label>
            </li>
          ))}
        </ul>
      )}
      {list.length > first && (visible.length < list.length || full) && (
        <button
          type="button"
          aria-expanded={full}
          onClick={() => unfold(f.folder, !full)}
          className="mt-2 flex min-h-11 items-center text-sm font-medium text-accent hover:underline"
          data-library-more={f.folder}
        >
          {full
            ? "Réduire"
            : list.length - visible.length === 1
              ? "Voir la dernière"
              : `Voir les ${list.length - visible.length} autres`}
          <span className="sr-only"> : {f.label}</span>
        </button>
      )}
    </Card>
  );
}

export type Manquants = { total: number; covered: number; top: MissingRow[] };

/** Produits les plus fréquents encore sans photo dans les comptes. */
export function ProduitsSansPhoto({ e, missing }: { e: Etat; missing: Manquants }) {
  const { setOpen, setMsg } = e;
  return (
    <Card className="mb-4" data-library-missing>
      <CardTitle
        hint={`${missing.covered} produit${missing.covered > 1 ? "s" : ""} sur ${missing.total} ont déjà une photo dans les comptes. Les plus fréquents sans photo :`}
      >
        Produits sans photo
      </CardTitle>
      <ul className="divide-y divide-border/70 text-sm">
        {missing.top.map((m) => (
          <li key={m.name} className="flex items-center gap-3 py-2">
            <span className="min-w-0 flex-1 break-words">{m.name}</span>
            <Badge>
              {m.restaurants} restaurant{m.restaurants > 1 ? "s" : ""}
            </Badge>
            <button
              type="button"
              className={small}
              onClick={() => {
                setMsg(null);
                setOpen({ kind: "add", name: m.name });
              }}
            >
              <Plus className="h-4 w-4" aria-hidden /> Photo
              <span className="sr-only">: {m.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
