"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { Building2, Search } from "lucide-react";
import { lookupSupplierAction } from "./actions";
import type { SupplierSuggestion } from "@/lib/services/purchasing/supplier-directory";
import {
  SUPPLIER_FILL_FIELDS,
  planSupplierFill,
  type SupplierFillChange,
  type SupplierFillKey,
} from "@/lib/purchasing/supplier-fill";
import { compactDigits, isValidSiret } from "@/lib/structure/identifiers";
import { envoiSansCoupure, MESSAGE_COUPURE } from "@/lib/web/coupure-reseau";

/**
 * Écrit une valeur dans un champ du formulaire, qu'il soit libre ou piloté par React (champ adresse à suggestions) :
 * le setter natif fait voir le changement à React. L'événement n'est pas « isTrusted » : le champ adresse ne relance
 * donc pas ses propres suggestions.
 */
function writeField(id: string, v: string) {
  const el = document.getElementById(id) as HTMLInputElement | null;
  if (!el) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function readFields(): Partial<Record<SupplierFillKey, string>> {
  const out: Partial<Record<SupplierFillKey, string>> = {};
  for (const f of SUPPLIER_FILL_FIELDS)
    out[f.key] = (document.getElementById(f.id) as HTMLInputElement | null)?.value ?? "";
  return out;
}

/** Remplit les champs vides tout de suite ; renvoie ce qui est déjà saisi et différent, à proposer. */
function applySuggestion(r: SupplierSuggestion): { filled: number; conflicts: SupplierFillChange[] } {
  const plan = planSupplierFill(readFields(), {
    name: r.name,
    siret: r.siret,
    vatNumber: r.vatNumber,
    addressLine: r.addressLine,
    postalCode: r.postalCode,
    city: r.city,
  });
  for (const c of plan.fill) writeField(c.id, c.proposed);
  return { filled: plan.fill.length, conflicts: plan.conflicts };
}

/** Ce que la fiche trouvée changerait dans la saisie : rien n'est remplacé sans un clic. */
function Proposals({
  name,
  filled,
  conflicts,
  onDone,
}: {
  name: string;
  filled: number;
  conflicts: SupplierFillChange[];
  onDone: (left: SupplierFillChange[]) => void;
}) {
  const replace = (list: SupplierFillChange[]) => {
    for (const c of list) writeField(c.id, c.proposed);
    onDone(conflicts.filter((c) => !list.includes(c)));
  };
  return (
    <div className="mt-2 rounded-xl border border-border bg-surface p-3 text-sm" data-supplier-proposals>
      <p className="text-xs text-muted">
        {filled > 0
          ? `${filled} champ${filled > 1 ? "s" : ""} rempli${filled > 1 ? "s" : ""} depuis l'annuaire (${name}).`
          : `Fiche trouvée : ${name}.`}
        {conflicts.length > 0
          ? " Ces champs sont déjà saisis, voulez-vous les remplacer ?"
          : " Relisez puis enregistrez."}
      </p>
      {conflicts.length > 0 && (
        <>
          <ul className="mt-2 divide-y divide-border">
            {conflicts.map((c) => (
              <li key={c.key} className="flex items-center gap-3 py-2" data-conflict={c.key}>
                <span className="w-20 shrink-0 text-xs text-muted">{c.label}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs text-muted line-through">{c.current}</span>
                  <span className="block truncate font-medium">{c.proposed}</span>
                </span>
                <button
                  type="button"
                  onClick={() => replace([c])}
                  className="shrink-0 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold hover:border-accent hover:text-accent touch-manipulation"
                >
                  Remplacer
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex gap-4">
            {conflicts.length > 1 && (
              <button
                type="button"
                onClick={() => replace(conflicts)}
                className="text-xs font-semibold text-accent hover:underline"
              >
                Tout remplacer
              </button>
            )}
            <button type="button" onClick={() => onDone([])} className="text-xs text-muted hover:text-fg">
              Garder ma saisie
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** Efface le message de la recherche quand le formulaire est remis à zéro (après « Créer le fournisseur »). */
function useClearOnReset(anchorId: string, clear: () => void) {
  const cb = useRef(clear);
  useEffect(() => {
    cb.current = clear;
  });
  useEffect(() => {
    const form = (document.getElementById(anchorId) as HTMLInputElement | null)?.form;
    if (!form) return;
    const onReset = () => cb.current();
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [anchorId]);
}

type Applied = { name: string; filled: number; conflicts: SupplierFillChange[] };

/**
 * Recherche de la fiche dans l'annuaire public des entreprises : on tape le nom ou le SIRET, on touche la bonne
 * entreprise et ALTAIR remplit nom, SIRET, TVA, adresse, code postal et ville. Ce qui est déjà saisi est proposé,
 * jamais écrasé. Rien n'est enregistré avant le bouton du formulaire.
 */
export function SupplierLookup() {
  const [q, setQ] = useState("");
  const [found, setResults] = useState<SupplierSuggestion[]>([]);
  const [failure, setError] = useState<string | null>(null);
  // Moins de 3 lettres : pas de suggestion ni d'erreur affichée.
  const searching = q.replace(/[^\p{L}\p{N}]/gu, "").length >= 3;
  const results = searching ? found : [];
  const error = searching ? failure : null;
  const [applied, setApplied] = useState<Applied | null>(null);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  useClearOnReset("s-lookup", () => {
    setApplied(null);
    setError(null);
  });
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (!searching) return;
    const n = ++seq.current;
    timer.current = setTimeout(
      () =>
        start(async () => {
          const r = await envoiSansCoupure(lookupSupplierAction(q), { ok: false as const, error: MESSAGE_COUPURE });
          if (n !== seq.current) return;
          if (r.ok) {
            setResults(r.results);
            setError(
              r.results.length ? null : "Aucune entreprise trouvée : vérifiez le nom ou remplissez la fiche à la main.",
            );
          } else {
            setResults([]);
            setError(r.error);
          }
        }),
      350,
    );
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [q, searching]);
  const pick = (r: SupplierSuggestion) => {
    seq.current++;
    setApplied({ name: r.name, ...applySuggestion(r) });
    setResults([]);
    setQ("");
  };
  return (
    <div className="rounded-xl border border-accent/25 bg-accent-soft/40 p-3 sm:col-span-2" data-supplier-lookup>
      <label htmlFor="s-lookup" className="mb-1.5 flex items-center gap-2 text-meta font-semibold">
        <Search className="h-4 w-4 text-accent" aria-hidden />
        Trouver la fiche du fournisseur
      </label>
      <input
        id="s-lookup"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Nom de l'entreprise ou SIRET"
        autoComplete="off"
        className="h-11 w-full rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs placeholder:text-muted"
      />
      {pending ? (
        <p className="mt-1 text-xs text-muted">Recherche dans l&apos;annuaire des entreprises…</p>
      ) : (
        !applied && (
          <p className="mt-1 text-xs text-muted">
            Nom, SIRET, TVA et adresse se remplissent depuis l&apos;annuaire public des entreprises.
          </p>
        )
      )}
      {error && (
        <p className="mt-1 text-xs text-warning" role="status">
          {error}
        </p>
      )}
      {results.length > 0 && (
        <ul
          className="mt-2 divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface"
          role="listbox"
          aria-label="Entreprises trouvées"
        >
          {results.map((r) => (
            <li key={r.siret}>
              <button
                type="button"
                onClick={() => pick(r)}
                className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-surface-2 touch-manipulation"
                data-suggestion={r.siret}
              >
                <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">
                    {r.name}
                    {r.closed && <span className="ml-2 text-xs font-normal text-danger">fermé</span>}
                  </span>
                  <span className="block truncate text-xs text-muted">
                    {[r.addressLine, [r.postalCode, r.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") ||
                      "Adresse non publiée"}{" "}
                    · SIRET {r.siret}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {applied && !results.length && (
        <Proposals
          {...applied}
          onDone={(left) => setApplied(left.length ? { ...applied, conflicts: left } : { ...applied, conflicts: [] })}
        />
      )}
    </div>
  );
}

/**
 * Sous le champ SIRET : dès qu'un SIRET valide est tapé (ou collé), ALTAIR retrouve l'entreprise et remplit la fiche,
 * comme la recherche du haut. Le SIRET déjà enregistré n'est pas relu à l'ouverture : seule une saisie déclenche la recherche.
 */
export function SiretLookup() {
  const [applied, setApplied] = useState<Applied | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const last = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useClearOnReset("s-siret", () => {
    setApplied(null);
    setError(null);
    setTimeout(() => {
      last.current = compactDigits((document.getElementById("s-siret") as HTMLInputElement | null)?.value);
    }, 0);
  });
  useEffect(() => {
    const input = document.getElementById("s-siret") as HTMLInputElement | null;
    if (!input) return;
    last.current = compactDigits(input.value);
    const run = () => {
      const n = compactDigits(input.value);
      if (!n || n === last.current) return;
      if (!/^\d{14}$/.test(n)) {
        setError(null);
        return;
      }
      last.current = n;
      if (!isValidSiret(n)) {
        setApplied(null);
        setError("Ce SIRET n'a pas une clé de contrôle valide : vérifiez les 14 chiffres.");
        return;
      }
      start(async () => {
        const r = await envoiSansCoupure(lookupSupplierAction(n), { ok: false as const, error: MESSAGE_COUPURE });
        if (!r.ok) {
          last.current = null;
          setApplied(null);
          setError(r.error);
          return;
        }
        const hit = r.results.find((x) => x.siret === n);
        if (!hit) {
          setApplied(null);
          setError("SIRET introuvable dans l'annuaire des entreprises : remplissez la fiche à la main.");
          return;
        }
        setError(null);
        setApplied({ name: hit.name + (hit.closed ? " (établissement fermé)" : ""), ...applySuggestion(hit) });
      });
    };
    const onInput = (e: Event) => {
      // Un SIRET posé par la recherche du haut ne relance pas une seconde recherche.
      if (!e.isTrusted) {
        last.current = compactDigits(input.value);
        return;
      }
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(run, 300);
    };
    input.addEventListener("input", onInput);
    return () => {
      input.removeEventListener("input", onInput);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  if (!pending && !error && !applied) return null;
  return (
    <div className="-mt-2 sm:col-span-2" data-siret-lookup>
      {pending ? (
        <p className="text-xs text-muted">Recherche du SIRET dans l&apos;annuaire…</p>
      ) : error ? (
        <p className="text-xs text-warning" role="status">
          {error}
        </p>
      ) : (
        applied && <Proposals {...applied} onDone={(left) => setApplied({ ...applied, conflicts: left })} />
      )}
    </div>
  );
}
