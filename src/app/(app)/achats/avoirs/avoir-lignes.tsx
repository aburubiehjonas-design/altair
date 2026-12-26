"use client";
/** Demande d'avoir : les produits, le total et les boutons d'ajout. */
import { Plus } from "lucide-react";
import { Button, Select } from "@/components/ui/primitives";
import { formatEUR } from "@/lib/finance/money";
import { GRID } from "./avoir-commun";
import type { CreditRequestProps, DemandeAvoir } from "./avoir-etat";
import { LigneAvoir } from "./avoir-ligne";

export function LignesAvoir({
  d,
  reasons,
  receivedLines,
}: { d: DemandeAvoir } & Pick<CreditRequestProps, "reasons" | "receivedLines">) {
  const { lines, total, ajouter } = d;
  return (
    <>
      <div className="rounded-xl border border-border">
        <div
          className={`${GRID} hidden gap-x-2 rounded-t-xl border-b border-border bg-surface-2/70 px-3 py-2.5 text-xs font-semibold text-muted xl:grid`}
          aria-hidden
        >
          <span>Produit</span>
          <span>Motif</span>
          <span>Quantité</span>
          <span>Unité</span>
          <span className="text-right">Prix HT</span>
          <span className="text-right">Montant HT</span>
          <span />
        </div>
        <ul className="divide-y divide-border/60">
          {lines.map((l, i) => (
            <LigneAvoir key={l.key} d={d} l={l} i={i} reasons={reasons} />
          ))}
        </ul>
        <div className="flex justify-between gap-3 border-t border-border px-3 py-3 font-semibold">
          <span>Total demandé HT</span>
          <span className="num">{total ? formatEUR(total) : "—"}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={() => ajouter()}>
          <Plus className="h-4 w-4" /> Ajouter une ligne
        </Button>
        {receivedLines.length > 0 && (
          <Select
            aria-label="Ajouter un produit livré"
            value=""
            onChange={(e) => {
              const r = receivedLines[Number(e.target.value)];
              if (r) ajouter(r);
            }}
            className="h-9 w-64 text-meta"
          >
            <option value="">Ajouter un produit livré…</option>
            {receivedLines.map((r, i) => (
              <option key={i} value={i}>
                {r.label}
              </option>
            ))}
          </Select>
        )}
      </div>
    </>
  );
}
