"use client";
import { useActionState, useState } from "react";
import { ArrowDown, ArrowUp, Check, Plus, Trash2 } from "lucide-react";
import { Alert, Input } from "@/components/ui/primitives";
import { IDLE } from "@/components/ui/action-form";
import { cn } from "@/components/ui/cn";
import { recipeCategoryIconUrl } from "@/lib/recipes/categories";
import { changeRecipeCategoryAction, saveRecipeCategoryAction } from "./actions";

type Cat = { id: string; name: string; icon: string };
const iconBtn = "grid h-10 w-10 shrink-0 place-items-center rounded-[10px] text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 touch-manipulation";

/** Choix de l'icône : la vignette ouvre une grille d'illustrations. */
function IconPicker({ icons, value, onChange, label }: { icons: string[]; value: string; onChange: (v: string) => void; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button type="button" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}
        className="grid h-12 w-12 place-items-center rounded-xl border border-border bg-surface hover:border-accent touch-manipulation">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={recipeCategoryIconUrl(value)} alt="" className="h-8 w-8" />
      </button>
      {open && (
        <div className="absolute left-0 top-14 z-20 grid w-[min(22rem,80vw)] grid-cols-6 gap-1 rounded-2xl border border-border bg-surface p-2 shadow-float sm:grid-cols-8" role="listbox" aria-label="Icônes">
          {icons.map((i) => (
            <button key={i} type="button" role="option" aria-selected={i === value} aria-label={i} onClick={() => { onChange(i); setOpen(false); }}
              className={cn("grid aspect-square place-items-center rounded-lg hover:bg-surface-2", i === value && "bg-accent/10 ring-2 ring-accent")}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={recipeCategoryIconUrl(i)} alt="" className="h-7 w-7" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Row({ cat, icons, first, last }: { cat: Cat; icons: string[]; first: boolean; last: boolean }) {
  const [s, save, saving] = useActionState(saveRecipeCategoryAction, IDLE);
  const [m, change, changing] = useActionState(changeRecipeCategoryAction, IDLE);
  const [icon, setIcon] = useState(cat.icon);
  const [name, setName] = useState(cat.name);
  const dirty = icon !== cat.icon || name.trim() !== cat.name;
  const msg = (m.status === "error" ? m : s.status === "error" ? s : null);
  return (
    <li className="border-b border-border/70 py-2 last:border-b-0" data-category-row={cat.name}>
      <div className="flex items-center gap-2">
        <form action={save} className="flex min-w-0 flex-1 items-center gap-2">
          <input type="hidden" name="id" value={cat.id} />
          <input type="hidden" name="icon" value={icon} />
          <IconPicker icons={icons} value={icon} onChange={setIcon} label={`Icône de ${cat.name}`} />
          <Input name="name" aria-label={`Nom de ${cat.name}`} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className="min-w-0 flex-1" />
          {dirty && <button type="submit" disabled={saving} aria-label={`Enregistrer ${cat.name}`} className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] bg-accent text-white"><Check className="h-5 w-5" /></button>}
        </form>
        <form action={change} className="flex shrink-0 items-center">
          <input type="hidden" name="id" value={cat.id} />
          <button type="submit" name="op" value="monter" disabled={first || changing} aria-label={`Monter ${cat.name}`} className={iconBtn}><ArrowUp className="h-4 w-4" /></button>
          <button type="submit" name="op" value="descendre" disabled={last || changing} aria-label={`Descendre ${cat.name}`} className={iconBtn}><ArrowDown className="h-4 w-4" /></button>
          <button type="submit" name="op" value="supprimer" disabled={changing} aria-label={`Supprimer ${cat.name}`} className={cn(iconBtn, "hover:bg-danger/8 hover:text-danger")}
            onClick={(e) => { if (!window.confirm(`Supprimer la catégorie « ${cat.name} » ? Ses fiches seront rangées automatiquement.`)) e.preventDefault(); }}><Trash2 className="h-4 w-4" /></button>
        </form>
      </div>
      {msg?.message && <div className="mt-2"><Alert tone="danger" title={msg.message} /></div>}
    </li>
  );
}

function AddRow({ icons }: { icons: string[] }) {
  const [s, save, saving] = useActionState(saveRecipeCategoryAction, IDLE);
  const [icon, setIcon] = useState("fork-and-knife-with-plate");
  const [name, setName] = useState("");
  return (
    <form action={async (f) => { save(f); setName(""); }} className="mt-4 flex items-center gap-2 border-t border-border pt-4" data-category-add>
      <input type="hidden" name="icon" value={icon} />
      <IconPicker icons={icons} value={icon} onChange={setIcon} label="Icône de la nouvelle catégorie" />
      <Input name="name" aria-label="Nouvelle catégorie" placeholder="Nouvelle catégorie" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className="min-w-0 flex-1" />
      <button type="submit" disabled={saving || name.trim().length < 2} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-[10px] bg-accent px-4 text-sm font-semibold text-white disabled:opacity-40"><Plus className="h-4 w-4" /> Ajouter</button>
      {s.status === "error" && s.message && <span className="sr-only" role="alert">{s.message}</span>}
      {s.status === "error" && s.message && <p className="text-sm text-danger">{s.message}</p>}
    </form>
  );
}

export function CategoryEditor({ categories, icons }: { categories: Cat[]; icons: string[] }) {
  return (
    <div>
      <ul>{categories.map((c, i) => <Row key={`${c.id}-${c.name}-${c.icon}`} cat={c} icons={icons} first={i === 0} last={i === categories.length - 1} />)}</ul>
      <AddRow icons={icons} />
    </div>
  );
}
