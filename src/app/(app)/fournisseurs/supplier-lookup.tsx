"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { Building2, Search } from "lucide-react";
import { lookupSupplierAction } from "./actions";
import type { SupplierSuggestion } from "@/lib/services/supplier-directory";

/**
 * Recherche de la fiche dans l'annuaire public des entreprises : on tape le nom (ou le SIRET), on touche la bonne
 * entreprise et ALTAIR remplit SIRET, TVA, adresse, code postal et ville. Rien n'est enregistré avant « Créer ».
 */
export function SupplierLookup({ onlyEmpty = false }: { onlyEmpty?: boolean }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SupplierSuggestion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (q.replace(/[^\p{L}\p{N}]/gu, "").length < 3) { setResults([]); setError(null); return; }
    timer.current = setTimeout(() => start(async () => {
      const r = await lookupSupplierAction(q);
      if (r.ok) { setResults(r.results); setError(r.results.length ? null : "Aucune entreprise trouvée : vérifiez le nom ou remplissez la fiche à la main."); }
      else { setResults([]); setError(r.error); }
    }), 350);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [q]);
  const fill = (r: SupplierSuggestion) => {
    const set = (id: string, v: string | null) => {
      const el = document.getElementById(id) as HTMLInputElement | null;
      if (!el || !v || (onlyEmpty && el.value.trim())) return;
      el.value = v;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    set("s-name", r.name); set("s-siret", r.siret); set("s-vatNumber", r.vatNumber);
    set("s-addressLine", r.addressLine); set("s-postalCode", r.postalCode); set("s-city", r.city);
    setPicked(r.name); setResults([]); setQ("");
  };
  return (
    <div className="rounded-xl border border-accent/25 bg-accent-soft/40 p-3 sm:col-span-2" data-supplier-lookup>
      <label htmlFor="s-lookup" className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold"><Search className="h-4 w-4 text-accent" aria-hidden />Trouver la fiche du fournisseur</label>
      <input id="s-lookup" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom de l'entreprise ou SIRET" autoComplete="off"
        className="h-11 w-full rounded-[10px] border border-border bg-field px-3 text-sm text-fg shadow-xs placeholder:text-muted" />
      <p className="mt-1 text-[11px] text-muted">{pending ? "Recherche dans l'annuaire des entreprises…" : picked ? `Fiche remplie depuis l'annuaire : ${picked}. Relisez puis enregistrez.` : "SIRET, TVA et adresse se remplissent depuis l'annuaire public des entreprises."}</p>
      {error && <p className="mt-1 text-xs text-warning" role="status">{error}</p>}
      {results.length > 0 && (
        <ul className="mt-2 divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface" role="listbox" aria-label="Entreprises trouvées">
          {results.map((r) => (
            <li key={r.siret}>
              <button type="button" onClick={() => fill(r)} className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-surface-2 touch-manipulation" data-suggestion={r.siret}>
                <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{r.name}{r.closed && <span className="ml-2 text-[11px] font-normal text-danger">fermé</span>}</span>
                  <span className="block truncate text-xs text-muted">{[r.addressLine, [r.postalCode, r.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || "Adresse non publiée"} · SIRET {r.siret}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
