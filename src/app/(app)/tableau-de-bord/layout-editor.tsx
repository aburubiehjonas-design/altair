"use client";
import { useState } from "react";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";

export interface EditorRow { key: string; label: string; visible: boolean; size: "s" | "m" | "l"; sizes: ("s" | "m" | "l")[] }
const SIZE_LABEL = { s: "Petit", m: "Moyen", l: "Large" } as const;

/**
 * Liste des widgets à ordonner par glisser-déposer (souris, tactile) ou avec les flèches (clavier), à afficher ou masquer
 * et à redimensionner. Les champs cachés `rank:`, `show:` et `size:` sont lus par l'action serveur.
 */
export function LayoutEditor({ rows: initial }: { rows: EditorRow[] }) {
  const [rows, setRows] = useState(initial);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const move = (from: number, to: number) => setRows((r) => {
    if (to < 0 || to >= r.length || from === to) return r;
    const next = [...r];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x!);
    return next;
  });
  const set = (key: string, patch: Partial<EditorRow>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  return (
    <ul className="divide-y divide-border/60 text-sm" data-layout-editor>
      {rows.map((b, i) => (
        <li key={b.key} data-layout-block={b.key}
          draggable onDragStart={(e) => { setDragging(b.key); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", b.key); }}
          onDragEnd={() => { setDragging(null); setOver(null); }}
          onDragOver={(e) => { if (!dragging) return; e.preventDefault(); setOver(b.key); }}
          onDrop={(e) => { e.preventDefault(); if (dragging) move(rows.findIndex((x) => x.key === dragging), i); setDragging(null); setOver(null); }}
          className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2 ${dragging === b.key ? "opacity-50" : ""} ${over === b.key && dragging !== b.key ? "border-t-2 border-t-accent" : ""}`}>
          <input type="hidden" name={`rank:${b.key}`} value={i + 1} />
          <span className="cursor-grab text-muted active:cursor-grabbing" title="Glisser pour déplacer" aria-hidden><GripVertical className="h-4 w-4" /></span>
          <span className="flex gap-0.5">
            <button type="button" onClick={() => move(i, i - 1)} disabled={i === 0} className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30" aria-label={`Monter ${b.label}`}><ArrowUp className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => move(i, i + 1)} disabled={i === rows.length - 1} className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30" aria-label={`Descendre ${b.label}`}><ArrowDown className="h-3.5 w-3.5" /></button>
          </span>
          <label className="flex min-w-48 flex-1 items-center gap-2">
            <input type="checkbox" name={`show:${b.key}`} checked={b.visible} onChange={(e) => set(b.key, { visible: e.target.checked })} />
            <span className={b.visible ? "" : "text-muted"}>{b.label}</span>
          </label>
          <span className="inline-flex rounded-lg border border-border p-0.5" role="radiogroup" aria-label={`Taille de ${b.label}`}>
            {b.sizes.map((sz) => (
              <label key={sz} className={`cursor-pointer rounded-md px-2 py-0.5 text-xs ${b.size === sz ? "bg-accent-soft font-semibold text-accent" : "text-muted hover:text-fg"}`}>
                <input type="radio" className="sr-only" name={`size:${b.key}`} value={sz} checked={b.size === sz} onChange={() => set(b.key, { size: sz })} />
                {SIZE_LABEL[sz]}
              </label>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}
