"use client";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Select } from "@/components/ui/primitives";

type Item = { id: string; name: string; unit: string };
const Items = createContext<readonly Item[]>([]);

/**
 * Liste des articles envoyée une seule fois pour toute la page (audit Achats du 21/12/2026, ACH100-06) : chaque ligne à relier
 * répétait les 900 articles (page de 1,4 Mo). Les options « Tous les articles » ne sont dessinées qu'au premier toucher du choix.
 */
export function ItemsProvider({ items, children }: { items: readonly Item[]; children: ReactNode }) {
  return <Items.Provider value={items}>{children}</Items.Provider>;
}

export function ItemSelect({
  label,
  suggestions,
}: {
  label: string;
  suggestions: readonly { itemId: string; name: string; unit: string; pct: number }[];
}) {
  const items = useContext(Items);
  const [open, setOpen] = useState(false);
  const show = () => setOpen(true);
  return (
    <Select
      name="itemId"
      defaultValue={suggestions[0]?.itemId ?? ""}
      aria-label={`Article pour ${label}`}
      className="h-9 max-w-[16rem] text-meta"
      required
      onFocus={show}
      onPointerDown={show}
      onKeyDown={show}
    >
      <option value="" disabled>
        Choisir un article…
      </option>
      {suggestions.length > 0 && (
        <optgroup label="Suggestions">
          {suggestions.map((x) => (
            <option key={x.itemId} value={x.itemId}>
              {x.name} ({x.unit}) · {x.pct} %
            </option>
          ))}
        </optgroup>
      )}
      {open && (
        <optgroup label="Tous les articles">
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name} ({i.unit})
            </option>
          ))}
        </optgroup>
      )}
      <option value="ignore">Pas un produit stocké (ignorer)</option>
    </Select>
  );
}
