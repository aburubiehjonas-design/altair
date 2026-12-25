"use client";
import { estCoupureReseau, selonPanne } from "@/lib/web/coupure-reseau";
import { useEffect, useId, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { MapPin } from "lucide-react";
import { Input } from "@/components/ui/primitives";
import { lookupAddressAction, type AddressLookupState } from "./actions";
import { oneLineAddress, type AddressKind, type AddressSuggestion } from "@/lib/structure/address-directory";

/**
 * Champ avec suggestions automatiques (Base Adresse Nationale, via la Géoplateforme de l'IGN, sans clé) :
 * - kind « address » : on tape l'adresse, on touche la bonne et ALTAIR remplit la voie, le code postal et la ville ;
 * - kind « municipality » : on tape la commune de naissance, ALTAIR remplit la commune et le département (et « France »).
 * La saisie à la main reste possible : sans réseau ou sans résultat, le champ reste un champ texte ordinaire.
 */
export function AddressField({
  id,
  name,
  defaultValue,
  kind,
  fill = {},
  invalid,
  placeholder,
  lookup = lookupAddressAction,
  oneLine = false,
}: {
  id: string;
  name: string;
  defaultValue: string;
  kind: AddressKind;
  /** Identifiants des champs à remplir au choix d'une suggestion. */
  fill?: { postalCode?: string; city?: string; department?: string; country?: string };
  invalid?: boolean;
  placeholder?: string;
  /** Recherche à utiliser (par défaut celle de la fiche salarié ; la fiche fournisseur a la sienne, droit Achats). */
  lookup?: (q: string, kind: AddressKind) => Promise<AddressLookupState>;
  /** Adresse complète sur une seule ligne (ex. siège social d'une société) : la suggestion choisie donne « voie, code postal ville ». */
  oneLine?: boolean;
}) {
  const [value, setValue] = useState(defaultValue);
  const [typed, setTyped] = useState(false);
  const [found, setResults] = useState<AddressSuggestion[]>([]);
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const [failure, setError] = useState<string | null>(null);
  // Moins de 3 lettres ou champ non tapé : pas de suggestion ni d'erreur affichée.
  const searching = typed && value.replace(/[^\p{L}\p{N}]/gu, "").length >= 3;
  const results = searching ? found : [];
  const error = searching ? failure : null;
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  const listId = useId();
  const latestDefault = useRef(defaultValue);
  useEffect(() => {
    latestDefault.current = defaultValue;
  }, [defaultValue]);
  // Champ piloté par React : le « reset » du formulaire (après un enregistrement réussi) ne le vide pas tout seul.
  useEffect(() => {
    const form = (document.getElementById(id) as HTMLInputElement | null)?.form;
    if (!form) return;
    const onReset = () =>
      setTimeout(() => {
        seq.current++;
        setValue(latestDefault.current);
        setTyped(false);
        setResults([]);
        setOpen(false);
      }, 0);
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [id]);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (!searching) return;
    const n = ++seq.current;
    timer.current = setTimeout(
      () =>
        start(async () => {
          // Réseau coupé pendant la frappe : l'adresse se tape à la main, la fiche en cours n'est pas perdue.
          const r = await lookup(value, kind).catch((e: unknown) => {
            if (!estCoupureReseau(e)) throw e;
            return { ok: false as const, error: selonPanne(e, "Pas de connexion : tapez l'adresse à la main.") };
          });
          if (n !== seq.current) return;
          if (r.ok) {
            setResults(r.results);
            setActive(-1);
            setOpen(true);
            setError(null);
          } else {
            setResults([]);
            setError(r.error);
          }
        }),
      300,
    );
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lookup et les setters sont stables ; seule la saisie relance la recherche
  }, [value, searching, kind]);

  const pick = (r: AddressSuggestion) => {
    const set = (target: string | undefined, v: string | null, onlyEmpty = false) => {
      if (!target || !v) return;
      const el = document.getElementById(target) as HTMLInputElement | null;
      if (!el || (onlyEmpty && el.value.trim())) return;
      el.value = v;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    setValue(kind === "municipality" ? (r.city ?? r.label) : oneLine ? oneLineAddress(r) : (r.street ?? r.label));
    set(fill.postalCode, r.postalCode);
    set(fill.city, r.city);
    set(fill.department, r.department);
    set(fill.country, "France", true);
    seq.current++;
    setTyped(false);
    setResults([]);
    setOpen(false);
    setActive(-1);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!open || !results.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (a + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (a <= 0 ? results.length - 1 : a - 1));
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      pick(results[active]!);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  const shown = open && results.length > 0;
  return (
    <div className="relative" data-address-field={kind}>
      <Input
        id={id}
        name={name}
        value={value}
        autoComplete="off"
        aria-invalid={invalid}
        placeholder={placeholder}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={listId}
        aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          setValue(e.target.value);
          setTyped(e.nativeEvent.isTrusted);
        }}
        onKeyDown={onKey}
        onFocus={() => {
          if (results.length) setOpen(true);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {pending && typed && <p className="mt-1 text-xs text-muted">Recherche…</p>}
      {error && (
        <p className="mt-1 text-xs text-warning" role="status">
          {error}
        </p>
      )}
      {typed &&
        !pending &&
        !error &&
        open &&
        results.length === 0 &&
        value.replace(/[^\p{L}\p{N}]/gu, "").length >= 3 && (
          <p className="mt-1 text-xs text-muted">Aucune suggestion : continuez à la main.</p>
        )}
      {shown && (
        <ul
          id={listId}
          role="listbox"
          aria-label={kind === "municipality" ? "Communes proposées" : "Adresses proposées"}
          className="absolute left-0 right-0 z-30 mt-1 max-h-72 overflow-auto rounded-xl border border-border bg-surface shadow-lg"
        >
          {results.map((r, i) => (
            <li key={`${r.label}-${i}`} id={`${listId}-${i}`} role="option" aria-selected={i === active}>
              <button
                type="button"
                tabIndex={-1}
                data-address-suggestion
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(r)}
                className={`flex w-full items-start gap-2.5 px-3 py-2.5 text-left touch-manipulation hover:bg-surface-2 ${i === active ? "bg-surface-2" : ""}`}
              >
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-fg">
                    {kind === "municipality" ? r.city : (r.street ?? r.city)}
                  </span>
                  <span className="block truncate text-xs text-muted">
                    {kind === "municipality"
                      ? [r.postalCode, r.departmentName ?? (r.department ? `Département ${r.department}` : null)]
                          .filter(Boolean)
                          .join(" · ")
                      : [[r.postalCode, r.city].filter(Boolean).join(" "), r.departmentName]
                          .filter(Boolean)
                          .join(" · ")}
                  </span>
                </span>
              </button>
            </li>
          ))}
          <li role="presentation" className="px-3 py-1.5 text-xs text-muted" aria-hidden>
            Base Adresse Nationale (IGN)
          </li>
        </ul>
      )}
    </div>
  );
}
