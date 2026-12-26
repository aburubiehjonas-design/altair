"use client";
/** Le bas de la fiche : coûts en direct, date de la nouvelle composition et enregistrement. */

import { Alert, Button, Input, Label } from "@/components/ui/primitives";
import { D } from "@/lib/finance/decimal";
import { formatEUR } from "@/lib/finance/money";
import { type Fiche } from "./recipe-form-etat";
import { pct } from "./recipe-form-commun";
/** Coût, prix conseillé et marge, recalculés à chaque frappe. */
function Couts({ f }: { f: Fiche }) {
  const { head, setHead, preview, margin, suggestion } = f;
  return (
    <dl
      className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm max-sm:w-full sm:grid-cols-[auto_auto_auto_auto] sm:gap-y-0.5"
      aria-live="polite"
    >
      <dt className="text-muted">Coût matière total</dt>
      <dd className="num text-right">{preview?.totalCost ? formatEUR(preview.totalCost) : "Donnée manquante"}</dd>
      <dt className="font-medium">Coût par portion</dt>
      <dd className="num text-right font-medium">
        {preview?.costPerPortion ? formatEUR(preview.costPerPortion) : "Donnée manquante"}
      </dd>
      <dt className="text-muted">Prix de vente HT</dt>
      <dd className="num text-right">{preview?.sellingPriceHt ? formatEUR(preview.sellingPriceHt) : "—"}</dd>
      <dt className="font-medium">Coût nourriture</dt>
      <dd className="num text-right font-medium">{preview?.foodCostPct ? pct(preview.foodCostPct) : "—"}</dd>
      <dt className="text-muted">Prix conseillé TTC</dt>
      <dd className="num text-right">
        {suggestion ? (
          <button
            type="button"
            className="font-semibold text-accent underline underline-offset-2"
            title={`Pour ${margin.replace(".", ",")} % de marge : ${formatEUR(suggestion.ht.round())} HT`}
            onClick={() => setHead({ ...head, sellingPriceTtc: suggestion.ttcRounded.toFixed().replace(".", ",") })}
          >
            {formatEUR(suggestion.ttcRounded)}
          </button>
        ) : (
          "—"
        )}
      </dd>
      <dt className="text-muted">Marge brute</dt>
      <dd className="num text-right">{preview?.foodCostPct ? pct(new D(100).minus(preview.foodCostPct)) : "—"}</dd>
    </dl>
  );
}

/** Reste visible pendant la saisie. */
export function PiedDeFiche({ f }: { f: Fiche }) {
  const { initial, state, pending, effectiveFrom, setEffectiveFrom, preview, margin, suggestion } = f;
  return (
    <div className="[@media(max-height:640px)]:static z-10 -mx-5 border-t border-border bg-surface/95 px-5 py-3 backdrop-blur sm:sticky sm:bottom-[var(--tabbar-h)] sm:-mx-6 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <Couts f={f} />
        <div className="flex flex-wrap items-end gap-3">
          {initial.id && (
            <div>
              <Label htmlFor="r-effective">Nouvelle composition à partir du</Label>
              <Input
                id="r-effective"
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                className="w-40"
                aria-describedby="r-effective-hint"
              />
            </div>
          )}
          <Button type="submit" disabled={pending}>
            {pending ? "Enregistrement…" : "Enregistrer la fiche"}
          </Button>
        </div>
      </div>
      {initial.id && (
        <p id="r-effective-hint" className="mt-2 text-xs text-muted">
          Si vous changez les ingrédients, les quantités, les portions ou le rendement, une nouvelle version de la fiche
          est créée à cette date (vide = aujourd&apos;hui). Les ventes d&apos;avant gardent l&apos;ancienne composition
          dans le stock théorique et le menu engineering.
        </p>
      )}
      {preview?.foodCostPct && new D(100).minus(preview.foodCostPct).lt(margin) && (
        <p className="mt-2 text-xs text-warning">
          Marge sous l&apos;objectif de {margin.replace(".", ",")} % : augmentez le prix (conseillé{" "}
          {suggestion ? formatEUR(suggestion.ttcRounded) : "—"} TTC) ou revoyez le grammage.
        </p>
      )}
      <div aria-live="polite" className="mt-2 empty:hidden">
        {state.message && <Alert tone={state.status === "success" ? "success" : "danger"} title={state.message} />}
      </div>
    </div>
  );
}
