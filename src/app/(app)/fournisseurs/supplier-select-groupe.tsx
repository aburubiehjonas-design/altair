"use client";
/** Fournisseurs à cocher : une famille repliable et ses fiches. */
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/components/ui/cn";
import type { ChoixFournisseurs, GroupeFournisseurs } from "./supplier-select-etat";

export function GroupeACocher({ c, g }: { c: ChoixFournisseurs; g: GroupeFournisseurs }) {
  const { selecting, selected, setSelected } = c;
  const n = g.items.filter((x) => selected.has(x.id)).length;
  return (
    <div className="relative">
      <details open className="group" data-supplier-family={g.family}>
        <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1.5 text-xs font-semibold uppercase tracking-wider text-muted [&::-webkit-details-marker]:hidden">
          <ChevronDown
            className="h-4 w-4 text-muted transition-transform group-[:not([open])]:-rotate-90"
            aria-hidden
          />
          <span>{g.family}</span>
          <span className="font-normal text-muted">{g.items.length}</span>
        </summary>
        <ul className="grid gap-2 pb-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {g.items.map((x) => (
            <FicheACocher key={x.id} c={c} x={x} />
          ))}
        </ul>
      </details>
      {/* Hors du titre repliable : un bouton dans un bouton n'est pas annoncé. */}
      {selecting && (
        <button
          type="button"
          className="absolute right-0 top-0 min-h-7 py-1.5 text-xs text-muted hover:text-fg"
          onClick={() => {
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
    </div>
  );
}

function FicheACocher({ c, x }: { c: ChoixFournisseurs; x: GroupeFournisseurs["items"][number] }) {
  const { selecting, selected, toggle } = c;
  const on = selected.has(x.id);
  return (
    <li className="relative">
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
}
