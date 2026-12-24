"use client";
import { useEffect, useRef, useState } from "react";
import { Input, Select } from "@/components/ui/primitives";
import { filterProducts } from "@/lib/purchasing/product-filter";
import { pluriel } from "@/lib/format/pluriel";

type Item = { id: string; name: string; price: string | null };
type Sub = { id: string; name: string; totalCost: string | null };

/** En dessous, la liste se lit d'un coup d'œil : pas de case de recherche. */
const SEARCH_FROM = 15;
const HITS = 6;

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
  const search = useRef<HTMLInputElement>(null);
  const long = items.length + subs.length >= SEARCH_FROM;
  const searching = long && !source;
  // Ligne ajoutée ou ingrédient à changer : prêt à taper. Une fiche ouverte n'a que des lignes remplies.
  useEffect(() => {
    if (searching) search.current?.focus();
  }, [searching]);

  const q = query.trim();
  const foundItems = searching && q ? filterProducts(items, q) : items;
  const foundSubs = searching && q ? filterProducts(subs, q) : subs;
  const hits = [
    ...foundItems.map((x) => ({ source: `item:${x.id}`, name: x.name, hint: "" })),
    ...foundSubs.map((x) => ({ source: `recipe:${x.id}`, name: x.name, hint: "préparation" })),
  ];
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
        <>
          <Input
            ref={search}
            type="search"
            value={query}
            placeholder={`Rechercher parmi ${pluriel(items.length + subs.length, "ingrédient")}`}
            aria-label={`Rechercher l'ingrédient ${index}`}
            className="h-10 text-meta lg:h-9"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault(); // Entrée prend le premier résultat, n'envoie pas la fiche
              if (q && hits[0]) choose(hits[0].source);
            }}
          />
          {q && (
            <div className="flex flex-wrap gap-2" data-ingredient-hits>
              {hits.slice(0, HITS).map((h) => (
                <button
                  key={h.source}
                  type="button"
                  className="min-h-11 rounded-lg border border-border bg-surface px-3 py-1.5 text-left text-sm hover:border-accent lg:min-h-0"
                  onClick={() => choose(h.source)}
                >
                  {h.name}
                  {h.hint && <span className="text-xs text-muted"> · {h.hint}</span>}
                </button>
              ))}
              <p role="status" className="self-center text-xs text-muted">
                {!hits.length
                  ? "Aucun ingrédient trouvé"
                  : hits.length > HITS
                    ? `et ${hits.length - HITS} autres : précisez`
                    : ""}
              </p>
            </div>
          )}
        </>
      )}
      <Select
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
