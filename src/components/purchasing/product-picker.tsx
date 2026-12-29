"use client";
import { useDeferredValue, useEffect, useRef, useState } from "react";
import { Input, Select } from "@/components/ui/primitives";
import { useSeen } from "@/components/ui/use-seen";
import { filterProducts } from "@/lib/purchasing/product-filter";
import { closeNames } from "@/lib/purchasing/product-search";
import { pluriel } from "@/lib/format/pluriel";

/** En dessous, la liste se lit d'un coup d'œil : pas de case de recherche. */
const SEARCH_FROM = 15;

/**
 * Choix d'un produit dans un formulaire (perte, transfert, date limite) : rien n'est choisi d'avance, et une recherche réduit
 * la liste quand elle est longue (sur téléphone, la liste du système n'a pas de recherche). Un seul résultat : il est choisi.
 */
export function ProductPicker({
  id,
  label,
  name = "itemId",
  unitName,
  items,
  value,
  onChange,
  required,
  initial = "",
}: {
  id?: string;
  /** Nom lu par les lecteurs d'écran quand le champ n'a pas d'étiquette visible. */
  label?: string;
  /** Vide : champ hors du formulaire (liste « Ajouter un produit »). */
  name?: string;
  /** Envoie aussi l'unité affichée du produit choisi, sous ce nom. */
  unitName?: string;
  items: readonly { id: string; name: string; unit?: string }[];
  value?: string;
  onChange?: (id: string) => void;
  required?: boolean;
  /** Produit remis après un enregistrement (fiche du produit) ; vide sinon. */
  initial?: string;
}) {
  const [own, setOwn] = useState(initial);
  const [tape, setQuery] = useState("");
  // La lettre s'écrit d'abord, la liste suit : avec 2 000 produits, chaque lettre attendait la liste entière (C11-133).
  const query = useDeferredValue(tape);
  const selected = value ?? own;
  const choose = (v: string) => {
    setOwn(v);
    onChange?.(v);
  };
  const select = useRef<HTMLSelectElement>(null);
  const latest = useRef(choose);
  useEffect(() => {
    latest.current = choose;
  });
  // Formulaire remis à zéro après l'enregistrement : le produit et la recherche aussi.
  useEffect(() => {
    const form = select.current?.form;
    const clear = () => {
      setQuery("");
      latest.current(initial);
    };
    form?.addEventListener("reset", clear);
    return () => form?.removeEventListener("reset", clear);
  }, [initial]);
  // Longue liste : ses choix sont écrits une fois le champ à l'écran (la fenêtre s'ouvre sans les attendre).
  const seen = useSeen(select, items.length < SEARCH_FROM);
  const exact = seen || query.trim() ? filterProducts(items, query) : [];
  // Proposés dans la liste, jamais choisis tout seuls.
  const close =
    query.trim() && !exact.length
      ? closeNames(
          items.map((i) => i.name),
          query,
        )
      : null;
  const found = close ? items.filter((i) => close.has(i.name)) : exact;
  const kept = found.some((i) => i.id === selected) ? undefined : items.find((i) => i.id === selected);
  return (
    <div className="space-y-2">
      {items.length >= SEARCH_FROM && (
        <Input
          type="search"
          value={tape}
          placeholder={`Rechercher parmi ${pluriel(items.length, "produit")}`}
          aria-label={label ? `Rechercher : ${label}` : "Rechercher un produit"}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault(); // Entrée filtre, n'envoie pas le formulaire
          }}
          onChange={(e) => {
            const q = e.target.value;
            setQuery(q);
            const hits = filterProducts(items, q);
            if (q.trim() && hits.length === 1) choose(hits[0]!.id);
          }}
        />
      )}
      {unitName && (
        <input type="hidden" name={unitName} value={items.find((i) => i.id === selected)?.unit ?? ""} readOnly />
      )}
      <Select
        ref={select}
        id={id}
        name={name || undefined}
        aria-label={label}
        required={required}
        value={selected}
        onChange={(e) => choose(e.target.value)}
      >
        <option value="">
          {!query.trim()
            ? "Choisir un produit…"
            : close
              ? `Aucun nom exact, ${pluriel(found.length, "proche")} : choisir…`
              : found.length
                ? `${pluriel(found.length, "produit trouvé", "produits trouvés")} : choisir…`
                : "Aucun produit trouvé"}
        </option>
        {(kept ? [kept, ...found] : found).map((i) => (
          <option key={i.id} value={i.id}>
            {i.unit ? `${i.name} (${i.unit})` : i.name}
          </option>
        ))}
      </Select>
    </div>
  );
}
