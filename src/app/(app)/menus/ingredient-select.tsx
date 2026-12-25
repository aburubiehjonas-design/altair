"use client";
import { useMemo, useRef, useState } from "react";
import { Select } from "@/components/ui/primitives";
import { useSeen } from "@/components/ui/use-seen";
import { filterProducts } from "@/lib/purchasing/product-filter";
import { SearchHits } from "@/components/purchasing/search-hits";

type Item = { id: string; name: string; price: string | null };
type Sub = { id: string; name: string; totalCost: string | null };

/** En dessous, la liste se lit d'un coup d'œil : pas de case de recherche. */
const SEARCH_FROM = 15;

/**
 * Ingrédient d'une fiche technique. Avec 1 000 produits, la liste du téléphone n'a pas de recherche et chaque ligne dessinait
 * tous les produits : on tape quelques lettres et on touche le bon. Rien n'est choisi d'avance. Une fois l'ingrédient choisi,
 * la ligne ne garde que lui ; « Changer d'ingrédient » rouvre la recherche.
 */
export function IngredientSelect({
  index,
  source,
  items,
  subs,
  onChoose,
}: {
  index: number;
  /** `item:<id>`, `recipe:<id>` ou vide tant que rien n'est choisi. */
  source: string;
  items: readonly Item[];
  subs: readonly Sub[];
  onChoose: (source: string) => void;
}) {
  const [query, setQuery] = useState("");
  const long = items.length + subs.length >= SEARCH_FROM;
  const searching = long && !source;
  // Longue liste : ses choix sont écrits une fois la ligne à l'écran, juste après son apparition.
  const select = useRef<HTMLSelectElement>(null);
  const ready = useSeen(select, !long) || !!query.trim();
  const foundItems = !ready ? [] : searching ? filterProducts(items, query) : items;
  const foundSubs = !ready ? [] : searching ? filterProducts(subs, query) : subs;
  const options = useMemo(
    () => [
      ...items.map((x) => ({ value: `item:${x.id}`, name: x.name })),
      ...subs.map((x) => ({ value: `recipe:${x.id}`, name: x.name, hint: "préparation" })),
    ],
    [items, subs],
  );
  const choose = (s: string) => {
    setQuery("");
    onChoose(s);
  };
  const only = long && source ? source : null;
  const shownItems = only ? items.filter((x) => `item:${x.id}` === only) : foundItems;
  const shownSubs = only ? subs.filter((x) => `recipe:${x.id}` === only) : foundSubs;
  const known =
    !source || shownItems.some((x) => `item:${x.id}` === source) || shownSubs.some((x) => `recipe:${x.id}` === source);
  return (
    <div className="col-span-2 min-w-0 space-y-2 lg:col-span-1">
      {searching && (
        <SearchHits
          label={`Rechercher l'ingrédient ${index}`}
          noun="ingrédient"
          options={options}
          onChoose={choose}
          onQuery={setQuery}
        />
      )}
      <Select
        ref={select}
        aria-label={`Ingrédient ${index}`}
        value={source}
        required
        onChange={(e) => choose(e.target.value)}
        className="h-10 text-meta lg:h-9"
      >
        <option value="" disabled={!only && !!source}>
          {only ? "Changer d'ingrédient…" : "Choisir un ingrédient…"}
        </option>
        {shownItems.length > 0 && (
          <optgroup label="Produits">
            {shownItems.map((x) => (
              <option key={x.id} value={`item:${x.id}`}>
                {x.name}
                {x.price ? "" : " (prix inconnu)"}
              </option>
            ))}
          </optgroup>
        )}
        {shownSubs.length > 0 && (
          <optgroup label="Préparations">
            {shownSubs.map((x) => (
              <option key={x.id} value={`recipe:${x.id}`}>
                {x.name}
                {x.totalCost ? "" : " (coût incomplet)"}
              </option>
            ))}
          </optgroup>
        )}
        {!known && <option value={source}>Ingrédient indisponible</option>}
      </Select>
    </div>
  );
}
