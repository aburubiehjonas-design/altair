"use client";
import { deNom } from "@/lib/format/lieu";
import { useActionState, useState } from "react";
import { ArrowDown, ArrowUp, Check, Plus, Trash2 } from "lucide-react";
import { Alert, Input, buttonClass } from "@/components/ui/primitives";
import { IDLE } from "@/components/ui/action-form";
import { cn } from "@/components/ui/cn";
import { IconPicker } from "@/components/ui/icon-picker";
import { changeRecipeCategoryAction, saveRecipeCategoryAction } from "./actions";
import { confirmClick } from "@/components/ui/confirm-dialog";
import { sansCoupure } from "@/lib/web/coupure-reseau";

type Cat = { id: string; name: string; icon: string };
const iconBtn =
  "grid h-10 w-10 shrink-0 place-items-center rounded-btn text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 touch-manipulation";

function Row({
  cat,
  icons,
  first,
  last,
  canDelete,
  ranger,
}: {
  cat: Cat;
  icons: string[];
  first: boolean;
  last: boolean;
  canDelete: boolean;
  /** Au téléphone, les flèches et la corbeille ne prennent une ligne de plus que si on les demande. */
  ranger: boolean;
}) {
  const [s, save, saving] = useActionState(sansCoupure(saveRecipeCategoryAction), IDLE);
  const [m, change, changing] = useActionState(sansCoupure(changeRecipeCategoryAction), IDLE);
  const [icon, setIcon] = useState(cat.icon);
  const [name, setName] = useState(cat.name);
  const dirty = icon !== cat.icon || name.trim() !== cat.name;
  const msg = m.status === "error" ? m : s.status === "error" ? s : null;
  return (
    <li className="border-b border-border/70 py-2 last:border-b-0" data-category-row={cat.name}>
      <div className="flex items-center gap-2 max-sm:flex-wrap max-sm:justify-end max-sm:gap-y-0">
        <form action={save} className="flex min-w-0 flex-1 max-sm:basis-full items-center gap-2">
          <input type="hidden" name="id" value={cat.id} />
          <input type="hidden" name="icon" value={icon} />
          <IconPicker icons={icons} value={icon} onChange={setIcon} label={`Icône ${deNom(cat.name)}`} />
          <Input
            name="name"
            aria-label={`Nom ${deNom(cat.name)}`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            className="min-w-0 flex-1"
          />
          {dirty && (
            <button
              type="submit"
              disabled={saving}
              aria-label={`Enregistrer ${cat.name}`}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-btn bg-accent text-white"
            >
              <Check className="h-5 w-5" />
            </button>
          )}
        </form>
        <form action={change} className={cn("flex shrink-0 items-center", !ranger && "max-sm:hidden")}>
          <input type="hidden" name="id" value={cat.id} />
          <button
            type="submit"
            name="op"
            value="monter"
            disabled={first || changing}
            aria-label={`Monter ${cat.name}`}
            className={iconBtn}
          >
            <ArrowUp className="h-4 w-4" />
          </button>
          <button
            type="submit"
            name="op"
            value="descendre"
            disabled={last || changing}
            aria-label={`Descendre ${cat.name}`}
            className={iconBtn}
          >
            <ArrowDown className="h-4 w-4" />
          </button>
          {canDelete && (
            <button
              type="submit"
              name="op"
              value="supprimer"
              disabled={changing}
              aria-label={`Supprimer ${cat.name}`}
              className={cn(iconBtn, "hover:bg-danger/8 hover:text-danger")}
              onClick={(e) =>
                confirmClick(e, `Supprimer la catégorie « ${cat.name} » ? Ses fiches seront rangées automatiquement.`)
              }
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </form>
      </div>
      {msg?.message && (
        <div className="mt-2">
          <Alert tone="danger" title={msg.message} />
        </div>
      )}
    </li>
  );
}

function AddRow({ icons }: { icons: string[] }) {
  const [s, save, saving] = useActionState(sansCoupure(saveRecipeCategoryAction), IDLE);
  const [icon, setIcon] = useState("fork-and-knife-with-plate");
  const [name, setName] = useState("");
  // Vidé seulement une fois la catégorie ajoutée : refusée (nom déjà pris, réseau coupé), le nom tapé reste à corriger.
  const [vue, setVue] = useState(s);
  if (s !== vue) {
    setVue(s);
    if (s.status === "success") setName("");
  }
  return (
    <form action={save} className="mt-4 flex items-center gap-2 border-t border-border pt-4" data-category-add>
      <input type="hidden" name="icon" value={icon} />
      <IconPicker icons={icons} value={icon} onChange={setIcon} label="Icône de la nouvelle catégorie" />
      <Input
        name="name"
        aria-label="Nouvelle catégorie"
        placeholder="Nouvelle catégorie"
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={40}
        className="min-w-0 flex-1"
      />
      <button
        type="submit"
        disabled={saving || name.trim().length < 2}
        className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-btn bg-accent px-4 text-sm font-semibold text-white disabled:opacity-40"
      >
        <Plus className="h-4 w-4" /> Ajouter
      </button>
      {s.status === "error" && s.message && (
        <span className="sr-only" role="alert">
          {s.message}
        </span>
      )}
      {s.status === "error" && s.message && <p className="text-sm text-danger">{s.message}</p>}
    </form>
  );
}

export function CategoryEditor({
  categories,
  icons,
  canDelete,
}: {
  categories: Cat[];
  icons: string[];
  /** Faux pour une personne limitée à un établissement : la catégorie sert à tous. */
  canDelete: boolean;
}) {
  const [ranger, setRanger] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-pressed={ranger}
        onClick={() => setRanger((r) => !r)}
        className={buttonClass("secondary", "sm") + " mb-2 w-full sm:hidden"}
        data-categories-ranger
      >
        {ranger ? "Terminé" : canDelete ? "Changer l'ordre ou supprimer" : "Changer l'ordre"}
      </button>
      <ul>
        {categories.map((c, i) => (
          <Row
            key={`${c.id}-${c.name}-${c.icon}`}
            cat={c}
            icons={icons}
            first={i === 0}
            last={i === categories.length - 1}
            canDelete={canDelete}
            ranger={ranger}
          />
        ))}
      </ul>
      <AddRow icons={icons} />
    </div>
  );
}
