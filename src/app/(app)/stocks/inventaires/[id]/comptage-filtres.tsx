"use client";
/** Comptage d'inventaire : recherche, scan, zone et puces. */
import { Search } from "lucide-react";
import { Alert } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { BarcodeScan } from "@/components/stock/barcode-scan";
import type { Calculs } from "./comptage-calculs";
import type { Comptage } from "./comptage-etat";

/** Chaque puce montre l'avancement de sa zone ou de sa catégorie. */
export function FiltresComptage({ c, k, zones: zoneChoices }: { c: Comptage; k: Calculs; zones: string[] }) {
  const { rows, here, setHere, noZone, cat, setCat, byZone, q, setQ, onlyTodo, setOnlyTodo, scan, onScan } = c;
  const { totalOf, chipOf, chips } = k;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <input
            aria-label="Rechercher un produit"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Rechercher un produit ou une famille"
            className="h-11 w-full rounded-btn border border-border pl-9 pr-3 text-sm text-fg shadow-xs placeholder:text-muted lg:h-10"
          />
        </div>
        <BarcodeScan onCode={onScan} label="Scanner" />
      </div>
      {noZone > 0 && zoneChoices.length > 0 && (
        <label className="flex flex-wrap items-center gap-2 text-meta" data-count-here>
          <span className="text-muted">Je compte dans</span>
          <select
            value={here}
            onChange={(e) => setHere(e.target.value)}
            className="h-11 rounded-btn border border-border bg-surface px-2 text-sm lg:h-10"
            aria-label="Zone où je compte"
          >
            <option value="">— (ne pas ranger)</option>
            {zoneChoices.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          {here && (
            <span className="text-muted">
              Les {noZone} produit{noZone > 1 ? "s" : ""} sans zone que vous comptez y seront rangés.
            </span>
          )}
        </label>
      )}
      {scan && (
        <div aria-live="polite" data-scan-result>
          <Alert tone={scan.tone} title={scan.text} />
        </div>
      )}
      <div
        className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
        role="group"
        aria-label={byZone ? "Zone" : "Catégorie"}
        data-count-chips={byZone ? "zone" : "categorie"}
      >
        {[["", "Tout"] as const, ...chips].map(([code, label]) => {
          const list = code ? rows.filter((r) => chipOf(r) === code) : rows;
          const done = list.filter((r) => totalOf(r) !== null).length;
          return (
            <button
              key={code || "all"}
              type="button"
              onClick={() => setCat(code)}
              aria-pressed={cat === code}
              data-chip={code || "tout"}
              className={cn(
                "h-10 shrink-0 rounded-full border px-3.5 text-meta font-semibold touch-manipulation",
                cat === code
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-border bg-surface text-muted hover:border-border-strong hover:text-fg",
              )}
            >
              {label}{" "}
              <span className={cn("num ml-1 text-xs", done === list.length && list.length ? "text-success" : "")}>
                {done}/{list.length}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-meta">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={onlyTodo}
            onChange={(e) => setOnlyTodo(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />{" "}
          À compter
        </label>
      </div>
    </div>
  );
}
