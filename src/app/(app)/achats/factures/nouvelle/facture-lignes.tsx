"use client";
/** Saisie d'une facture : tableau des lignes, en cartes au téléphone. */
import { Trash2 } from "lucide-react";
import { Input, Select } from "@/components/ui/primitives";
import { EXPENSE_CATEGORIES } from "@/lib/finance/operating-result";
import { FR_VAT_RATES } from "@/lib/finance/vat";
import { formatEUR } from "@/lib/finance/money";
import { formatVatRate } from "@/lib/finance/format";
import { cell, lab, UNITS, type Line } from "./facture-commun";
import type { Facture } from "./facture-etat";

export function LignesFacture({ f }: { f: Facture }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-sm max-xl:block xl:min-w-[1080px]">
        <thead className="bg-surface-2/70 text-xs font-semibold text-muted max-xl:sr-only [&_th]:font-semibold">
          <tr>
            <th className="py-2.5 pl-3 pr-2 text-left">Désignation</th>
            <th className="px-2 text-left">Catégorie</th>
            <th className="px-2 text-left">Quantité</th>
            <th className="px-2 text-left">Unité</th>
            <th className="px-2 text-left">Prix unitaire HT</th>
            <th className="px-2 text-left">TVA</th>
            <th className="px-2 text-right">Total HT</th>
            <th className="px-2 text-center" title="Suivre le prix de cet article">
              Suivi prix
            </th>
            <th className="px-2">
              <span className="sr-only">Supprimer</span>
            </th>
          </tr>
        </thead>
        <tbody className="max-xl:block">
          {f.lines.map((l, i) => (
            <LigneFacture key={l.key} f={f} l={l} i={i} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LigneFacture({ f, l, i }: { f: Facture; l: Line; i: number }) {
  const { lines, setLines, update, pickItem, preview } = f;
  return (
    <tr className="border-t border-border/60 max-xl:grid max-xl:grid-cols-2 sm:max-xl:grid-cols-4 max-xl:gap-3 max-xl:p-3 max-xl:first:border-t-0">
      <td data-label="Désignation" className={`p-2 pl-3 max-xl:col-span-2 ${lab}`}>
        <Input
          aria-label={`Désignation ligne ${i + 1}`}
          list="known-items"
          value={l.label}
          onChange={(e) => pickItem(l.key, e.target.value)}
          className={cell + " xl:min-w-56"}
          placeholder="Ex. Beurre doux AOP"
        />
      </td>
      <td data-label="Catégorie" className={`p-2 max-xl:col-span-2 ${lab}`}>
        <Select
          aria-label={`Catégorie ligne ${i + 1}`}
          value={l.category}
          onChange={(e) => update(l.key, { category: e.target.value })}
          className={cell + " w-full xl:w-48"}
        >
          {EXPENSE_CATEGORIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </Select>
      </td>
      <td data-label="Quantité" className={`p-2 ${lab}`}>
        <Input
          aria-label={`Quantité ligne ${i + 1}`}
          inputMode="decimal"
          value={l.quantity}
          onChange={(e) => update(l.key, { quantity: e.target.value })}
          className={cell + " w-full xl:w-24"}
        />
      </td>
      <td data-label="Unité" className={`p-2 ${lab}`}>
        <Select
          aria-label={`Unité ligne ${i + 1}`}
          value={l.unit}
          onChange={(e) => update(l.key, { unit: e.target.value })}
          className={cell + " w-full xl:w-32"}
        >
          {(UNITS.includes(l.unit) ? UNITS : [l.unit, ...UNITS]).map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </Select>
      </td>
      <td data-label="Prix unitaire HT" className={`p-2 ${lab}`}>
        <Input
          aria-label={`Prix unitaire HT ligne ${i + 1}`}
          inputMode="decimal"
          value={l.unitPriceHt}
          onChange={(e) => update(l.key, { unitPriceHt: e.target.value })}
          className={cell + " w-full xl:w-28"}
          placeholder="0,00"
        />
      </td>
      <td data-label="TVA" className={`p-2 ${lab}`}>
        <Select
          aria-label={`TVA ligne ${i + 1}`}
          value={l.vatRate}
          onChange={(e) => update(l.key, { vatRate: e.target.value })}
          className={cell + " w-full xl:w-24"}
        >
          {FR_VAT_RATES.map((r) => (
            <option key={r.code} value={r.rate}>
              {formatVatRate(r.rate)}
            </option>
          ))}
        </Select>
      </td>
      <td
        data-label="Total HT"
        className={`num whitespace-nowrap px-2 text-right max-xl:text-left max-xl:font-semibold ${lab} max-xl:before:font-sans`}
      >
        {preview.ok ? formatEUR(preview.lineHt[i]!) : "—"}
      </td>
      <td data-label="Suivi prix" className={`px-2 text-center max-xl:text-left ${lab}`}>
        <input
          type="checkbox"
          aria-label={`Suivre le prix ligne ${i + 1}`}
          checked={l.trackPrice}
          onChange={(e) => update(l.key, { trackPrice: e.target.checked })}
          className="h-4 w-4 align-middle"
        />
      </td>
      <td
        className={`p-2 pr-3 max-xl:col-span-2 sm:max-xl:col-span-4 max-xl:justify-end max-xl:border-t max-xl:border-border/60 max-xl:p-0 max-xl:pt-2 ${lines.length === 1 ? "max-xl:hidden" : "max-xl:flex"}`}
      >
        <button
          type="button"
          onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
          disabled={lines.length === 1}
          className="grid h-8 w-8 place-items-center rounded-btn text-muted hover:bg-danger/8 hover:text-danger disabled:cursor-not-allowed disabled:opacity-40"
          aria-label={`Supprimer la ligne ${i + 1}`}
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </td>
    </tr>
  );
}
