"use client";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/primitives";
import { NATIONALITIES, canonicalNationality, countrySuggestions } from "@/lib/team/nationalities";

/**
 * Pays avec suggestions pendant la frappe (demande de Jonas du 19/12 : « avoir des propositions en écrivant ») :
 * « ban » propose Bangladesh, « all » Allemagne. France et Espagne en tête, puis l'ordre alphabétique.
 * - mode « country » (pays de naissance) : le champ garde le nom du pays ; la saisie libre reste possible.
 * - mode « nationality » : on choisit un pays, la fiche garde la nationalité (« bangladaise ») dans un champ caché.
 * Champ non piloté : la commune de naissance peut le remplir (« France ») comme avant.
 */
export function CountryField({
  id,
  name,
  defaultValue,
  mode,
  invalid,
  placeholder,
}: {
  id: string;
  name: string;
  defaultValue: string;
  mode: "country" | "nationality";
  invalid?: boolean;
  placeholder?: string;
}) {
  const initialNat = mode === "nationality" ? (canonicalNationality(defaultValue) ?? defaultValue) : "";
  const initialText =
    mode === "nationality" ? (NATIONALITIES.find(([, n]) => n === initialNat)?.[0] ?? defaultValue) : defaultValue;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [nat, setNat] = useState(initialNat);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const results = useMemo(() => countrySuggestions(query, mode), [query, mode]);

  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    const onReset = () =>
      setTimeout(() => {
        if (input.current) input.current.value = initialText;
        setNat(initialNat);
        setOpen(false);
      }, 0);
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [initialText, initialNat]);

  const pick = ([country, n]: readonly [string, string]) => {
    if (input.current) input.current.value = country;
    if (mode === "nationality") setNat(n);
    setOpen(false);
    setActive(-1);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!open || !results.length) {
      if (e.key === "ArrowDown") setOpen(true);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (a + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (a <= 0 ? results.length - 1 : a - 1));
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      pick(results[active]!);
    } else if (e.key === "Escape") setOpen(false);
  };
  const shown = open && results.length > 0;
  return (
    <div className="relative" data-country-field={mode}>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
        <Input
          ref={input}
          id={id}
          name={mode === "country" ? name : undefined}
          defaultValue={initialText}
          autoComplete="off"
          aria-invalid={invalid}
          placeholder={placeholder ?? "Tapez le pays, ALTAIR propose"}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={shown}
          aria-controls={listId}
          aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
          className="pl-9"
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActive(-1);
            // Nationalité : la saisie exacte d'un pays ou d'une nationalité de la liste suffit, sans cliquer.
            if (mode === "nationality") setNat(canonicalNationality(e.target.value) ?? "");
          }}
          onKeyDown={onKey}
          onFocus={() => {
            setQuery("");
            setOpen(true);
          }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
        />
      </div>
      {mode === "nationality" && <input type="hidden" name={name} value={nat} />}
      {shown && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Pays proposés"
          className="absolute left-0 right-0 z-30 mt-1 max-h-72 overflow-auto rounded-xl border border-border bg-surface shadow-lg"
        >
          {results.map((r, i) => (
            <li key={r[0]} id={`${listId}-${i}`} role="option" aria-selected={i === active}>
              <button
                type="button"
                tabIndex={-1}
                data-country-suggestion
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(r)}
                className={`flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm touch-manipulation hover:bg-surface-2 ${i === active ? "bg-surface-2" : ""}`}
              >
                <span className="font-medium text-fg">{r[0]}</span>
                {mode === "nationality" && <span className="text-xs text-muted">{r[1]}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
