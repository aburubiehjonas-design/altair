"use client";
/** Demande d'avoir : un produit à réclamer. */
import { Trash2 } from "lucide-react";
import { Input, Select } from "@/components/ui/primitives";
import { Stepper } from "@/components/ui/stepper";
import { formatEUR } from "@/lib/finance/money";
import { cell, fr, GRID, priceGap, type Line } from "./avoir-commun";
import type { CreditRequestProps, DemandeAvoir } from "./avoir-etat";

/** Sous l'ordinateur, chaque case porte son titre : le tableau n'a plus de ligne d'en-tête (C03-265). */
const Titre = ({ children }: { children: string }) => (
  <span className="mb-1 block text-xs font-medium text-muted xl:hidden" aria-hidden>
    {children}
  </span>
);

export function LigneAvoir({
  d,
  l,
  i,
  reasons,
}: { d: DemandeAvoir; l: Line; i: number } & Pick<CreditRequestProps, "reasons">) {
  const { setLines, update, pickLabel, pickReason, amounts } = d;
  return (
    <li className={`${GRID} grid grid-cols-2 items-start lg:grid-cols-4 gap-x-2 gap-y-2 px-3 py-2.5`}>
      <div className="col-span-2 xl:col-span-1">
        <Titre>Produit</Titre>
        <Input
          aria-label={`Produit ${i + 1}`}
          list="cr-items"
          value={l.label}
          onChange={(e) => pickLabel(l.key, e.target.value)}
          placeholder="Nom du produit"
          className={cell}
        />
        <Input
          aria-label={`Précision ${i + 1}`}
          value={l.note}
          onChange={(e) => update(l.key, { note: e.target.value })}
          placeholder="Précision (facultatif)"
          className="mt-1 h-8 text-xs"
        />
      </div>
      <div className="col-span-2 xl:col-span-1">
        <Titre>Motif</Titre>
        <Select
          aria-label={`Motif ${i + 1}`}
          value={l.reason}
          onChange={(e) => pickReason(l.key, e.target.value)}
          className={cell}
        >
          {reasons.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Titre>Quantité</Titre>
        <Stepper
          label={`Quantité ${i + 1}`}
          value={l.quantity}
          onChange={(v) => update(l.key, { quantity: v })}
          size="sm"
        />
      </div>
      <div>
        <Titre>Unité</Titre>
        <Input
          aria-label={`Unité ${i + 1}`}
          value={l.unit}
          disabled={!!l.itemId}
          onChange={(e) => update(l.key, { unit: e.target.value })}
          className={`${cell} xl:px-2`}
        />
      </div>
      <div>
        <Titre>{l.reason === "erreur_prix" ? "Écart HT" : "Prix HT"}</Titre>
        {l.reason === "erreur_prix" ? (
          <p className="num text-right text-meta text-muted flex h-10 items-center justify-end xl:h-9" data-credit-gap>
            {priceGap(l) ? `${fr(priceGap(l)!.toDecimalPlaces(4).toString())} €` : "—"}
          </p>
        ) : (
          <Input
            aria-label={`Prix HT ${i + 1}`}
            inputMode="decimal"
            value={l.unitPriceHt}
            onChange={(e) => update(l.key, { unitPriceHt: e.target.value })}
            placeholder="0,00"
            className={`${cell} text-right`}
          />
        )}
      </div>
      <div className="text-right">
        <Titre>Montant HT</Titre>
        <p className="num flex h-10 items-center justify-end font-medium xl:h-9 xl:font-normal">
          {amounts[i] ? formatEUR(amounts[i]!) : "—"}
        </p>
      </div>
      <button
        type="button"
        aria-label={`Retirer la ligne ${i + 1}`}
        onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
        className="col-span-full flex h-10 items-center justify-center gap-1 rounded-btn text-xs text-muted hover:bg-surface-2 hover:text-danger xl:col-span-1 xl:w-9"
      >
        <Trash2 className="h-4 w-4" aria-hidden />
        <span className="xl:hidden">Retirer la ligne</span>
      </button>
      {l.reason === "erreur_prix" && <DifferencePrix d={d} l={l} i={i} />}
    </li>
  );
}

/** Erreur de prix : prix convenu, prix du BL et leur différence. */
function DifferencePrix({ d, l, i }: { d: DemandeAvoir; l: Line; i: number }) {
  const { update } = d;
  return (
    <div
      className="col-span-full flex flex-wrap items-end gap-3 rounded-lg bg-surface-2/60 px-3 py-2"
      data-credit-price-gap
    >
      <label className="text-xs text-muted">
        Prix mercuriale HT
        <Input
          aria-label={`Prix mercuriale ${i + 1}`}
          inputMode="decimal"
          value={l.expectedUnitPriceHt ?? ""}
          onChange={(e) => update(l.key, { expectedUnitPriceHt: e.target.value })}
          placeholder="Prix convenu"
          className="mt-1 h-9 w-28 text-right text-meta"
        />
      </label>
      <label className="text-xs text-muted">
        Prix du BL HT
        <Input
          aria-label={`Prix du BL ${i + 1}`}
          inputMode="decimal"
          value={l.deliveredUnitPriceHt ?? ""}
          onChange={(e) => update(l.key, { deliveredUnitPriceHt: e.target.value })}
          placeholder="Prix livré"
          className="mt-1 h-9 w-28 text-right text-meta"
        />
      </label>
      <p className="pb-2 text-sm">
        {(() => {
          const g = priceGap(l);
          return g === null ? (
            <span className="text-muted">Différence calculée automatiquement</span>
          ) : g.lte(0) ? (
            <span className="text-danger">Le prix du BL doit dépasser la mercuriale</span>
          ) : (
            <>
              Différence <span className="num font-semibold">{fr(g.toDecimalPlaces(4).toString())} € HT</span> par{" "}
              {l.unit}
            </>
          );
        })()}
      </p>
    </div>
  );
}
