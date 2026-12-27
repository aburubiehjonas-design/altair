"use client";
import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/primitives";
import { filterProducts } from "@/lib/purchasing/product-filter";
import { closeNames, closeNote } from "@/lib/purchasing/product-search";
import { pluriel } from "@/lib/format/pluriel";

const HITS = 6;
export type SearchOption = { value: string; name: string; hint?: string };

/**
 * Choisir un produit parmi des centaines : quelques lettres, puis toucher le bon (Entrée prend le premier). La liste du
 * téléphone n'a pas de recherche, et une liste complète par ligne bloquait les grands formulaires.
 */
export function SearchHits({
  label,
  noun,
  options,
  onChoose,
  onQuery,
  suggestions = [],
  adding = false,
}: {
  /** Nom lu par les lecteurs d'écran. */
  label: string;
  /** « ingrédient », « produit »… : texte du champ vide. */
  noun: string;
  options: readonly SearchOption[];
  onChoose: (value: string) => void;
  /** Saisie en cours, pour réduire aussi une liste voisine. */
  onQuery?: (query: string) => void;
  /** Montrés tant que rien n'est tapé (les produits du fournisseur choisi). */
  suggestions?: readonly SearchOption[];
  /** Champ toujours à l'écran, pour ajouter plusieurs produits à la suite : pas de clavier ouvert d'office. */
  adding?: boolean;
}) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // N'apparaît qu'après un geste (ligne ajoutée, « Changer ») : prêt à taper.
  useEffect(() => {
    if (!adding) input.current?.focus();
  }, [adding]);
  const choose = (v: string) => {
    if (adding) setQuery("");
    onChoose(v);
  };
  const q = query.trim();
  const exact = q ? filterProducts(options, q) : suggestions;
  const close =
    q && !exact.length
      ? closeNames(
          options.map((o) => o.name),
          q,
        )
      : null;
  const hits = close ? options.filter((o) => close.has(o.name)) : exact;
  return (
    <>
      <Input
        ref={input}
        type="search"
        value={query}
        placeholder={`Rechercher parmi ${pluriel(options.length, noun)}`}
        aria-label={label}
        className="h-10 text-meta lg:h-9"
        onChange={(e) => {
          setQuery(e.target.value);
          onQuery?.(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault(); // n'envoie pas le formulaire
          // Un nom seulement proche se choisit au doigt, jamais par Entrée.
          if (q && exact[0]) choose(exact[0].value);
        }}
      />
      {(q || hits.length > 0) && (
        <div className="flex flex-wrap gap-2" data-search-hits>
          {close && (
            <p role="status" className="w-full text-xs text-warning" data-close-names>
              {closeNote(q)}
            </p>
          )}
          {hits.slice(0, HITS).map((h) => (
            <button
              key={h.value}
              type="button"
              className="min-h-11 rounded-lg border border-border bg-surface px-3 py-1.5 text-left text-sm hover:border-accent lg:min-h-0"
              onClick={() => choose(h.value)}
            >
              {h.name}
              {h.hint && <span className="text-xs text-muted"> · {h.hint}</span>}
            </button>
          ))}
          <p role="status" className="self-center text-xs text-muted">
            {!hits.length
              ? "Aucun résultat"
              : hits.length > HITS
                ? `et ${pluriel(hits.length - HITS, "autre")} : précisez`
                : ""}
          </p>
        </div>
      )}
    </>
  );
}
