"use client";
import { SHEETS_KEY, doneOf, withDone } from "@/lib/recipes/sheet-progress";
import { readStored, useStored, writeStored } from "@/lib/react/use-stored";

const save = (sheet: string, done: string[]) => writeStored(SHEETS_KEY, withDone(readStored(SHEETS_KEY), sheet, done));

/** Case à cocher de la fiche : ingrédient pesé ou étape faite. Marche sans réseau, gardée si l'on change de page. */
export function SheetCheck({ sheet, mark }: { sheet: string; mark: string }) {
  const done = doneOf(useStored(SHEETS_KEY), sheet);
  return (
    <input
      id={`fab-${mark}`}
      type="checkbox"
      checked={done.includes(mark)}
      onChange={(e) => {
        const now = doneOf(readStored(SHEETS_KEY), sheet).filter((x) => x !== mark);
        save(sheet, e.target.checked ? [...now, mark] : now);
      }}
      className="h-6 w-6 shrink-0 accent-[var(--accent)]"
    />
  );
}

export function SheetReset({ sheet }: { sheet: string }) {
  const done = doneOf(useStored(SHEETS_KEY), sheet);
  if (!done.length) return null;
  return (
    <button
      type="button"
      onClick={() => save(sheet, [])}
      className="mb-6 text-sm text-accent underline underline-offset-2 print:hidden"
    >
      Tout décocher ({done.length})
    </button>
  );
}
