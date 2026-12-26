"use client";

import { trouve } from "@/lib/format/sans-accent";

import { DialogKeyboard } from "@/components/ui/dialog-keyboard";

import { useState } from "react";

import { Search, X } from "lucide-react";

import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";

import { Button } from "@/components/ui/primitives";

import { type Supplier } from "./commun";
/** Volet « Fournisseurs » : n'afficher que les produits des fournisseurs cochés. */
export function SupplierDrawer({
  suppliers,
  counts,
  selected,
  matching,
  onClose,
  onApply,
}: {
  suppliers: Supplier[];
  counts: Map<string, number>;
  selected: string[];
  matching: (ids: string[]) => number;
  onClose: () => void;
  onApply: (ids: string[]) => void;
}) {
  const [ids, setIds] = useState(selected);
  const [q, setQ] = useState("");
  const list = suppliers.filter((x) => !q.trim() || trouve(x.name, q));
  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Fournisseurs"
      data-supplier-drawer
    >
      <DialogKeyboard />
      <button
        type="button"
        aria-label="Fermer"
        onClick={onClose}
        className="absolute inset-0 bg-fg/30 backdrop-blur-sm"
      />
      <div className="relative flex h-full w-full max-w-md flex-col bg-surface shadow-float">
        <div className="flex items-center justify-between border-b border-border px-6 py-5">
          <h2 className="text-2xl font-bold">Fournisseurs</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-6 pt-4">
          <p className="mb-2 text-meta text-muted">Les fournisseurs des offres retenues dans votre catalogue.</p>
          <label className="relative block">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <span className="sr-only">Rechercher un fournisseur</span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Rechercher un fournisseur…"
              className="h-11 w-full rounded-xl border border-border bg-field pl-9 pr-3 text-sm"
            />
          </label>
        </div>
        <ul className="flex-1 divide-y divide-border overflow-y-auto px-6 py-2">
          {list.map((x) => (
            <li key={x.id}>
              <label className="flex cursor-pointer items-center gap-3 py-3">
                <input
                  type="checkbox"
                  checked={ids.includes(x.id)}
                  onChange={(e) => setIds((v) => (e.target.checked ? [...v, x.id] : v.filter((y) => y !== x.id)))}
                  className="h-5 w-5"
                />
                <SupplierAvatar id={x.id} name={x.name} logo={x.logo} size="sm" />
                <span className="min-w-0 flex-1 truncate font-medium">{x.name}</span>
                <span className="text-xs text-muted">
                  {counts.get(x.id) ?? 0} produit{(counts.get(x.id) ?? 0) > 1 ? "s" : ""}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between gap-3 border-t border-border px-6 py-4">
          <Button type="button" variant="secondary" onClick={() => setIds([])}>
            Tout effacer
          </Button>
          <Button type="button" onClick={() => onApply(ids)} data-supplier-apply>
            Afficher {matching(ids)} produit{matching(ids) > 1 ? "s" : ""}
          </Button>
        </div>
      </div>
    </div>
  );
}
