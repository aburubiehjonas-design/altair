"use client";
/** Comptage d'inventaire : un produit et ses cases. */
import { packName } from "@/lib/purchasing/count-units";
import { unitCount } from "@/lib/format/quantite";
import { memo } from "react";
import { Stepper } from "@/components/ui/stepper";
import { cn } from "@/components/ui/cn";
import { D } from "@/lib/finance";
import type { CountEntry as Entry } from "@/lib/stock/count-draft";
import { isNum } from "@/lib/ui/quantity-input";
import { AFTER_DOT, entryInvalid, entryTotal, type CountRow } from "./comptage-commun";

export const CountLine = memo(function CountLine({
  r,
  entry,
  onChange: change,
}: {
  r: CountRow;
  entry: Entry;
  onChange: (itemId: string, p: Partial<Entry>) => void;
}) {
  const total = entryTotal(entry, r.packSize);
  const invalid = entryInvalid(entry);
  const onChange = (p: Partial<Entry>) => change(r.itemId, p);
  const ref = r.expected ?? r.theoretical;
  // Pas d'écart contre un théorique inconnu ou nul (stock jamais suivi) : il n'aurait aucun sens (A-08).
  const gap = total !== null && ref != null && !new D(ref).isZero() ? total.minus(ref) : null;
  const pack = r.packSize ? `${packName(r.packLabel) ?? "Colis"} de ${unitCount(r.packSize, r.unit)}` : null;
  return (
    <li
      data-ligne={r.itemId}
      className={cn(
        // Lignes hors écran non dessinées par le navigateur (content-visibility) : avec 1 000 produits, chaque chiffre
        // tapé recalculait la mise en page des ~18 000 éléments de la page.
        "flex flex-col gap-2 px-3 py-2.5 [contain-intrinsic-size:auto_7rem] [content-visibility:auto] sm:flex-row sm:items-center sm:gap-4",
        total !== null && "bg-success/5",
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="font-medium leading-snug">{r.name}</p>
        {/* Séparateur « · » seulement ENTRE deux informations (avant : « · aucun prix » quand rien ne précédait). */}
        <p className="mt-0.5 text-xs text-muted">
          {r.theoretical !== null && !new D(r.theoretical).isZero() && (
            <span className={AFTER_DOT}>Théorique : {unitCount(r.theoretical, r.unit)}</span>
          )}
          {r.expected != null && (
            <span
              className={AFTER_DOT}
              title="Stock théorique moins la consommation des ventes de caisse d'après les fiches (estimation)"
            >
              attendu selon les ventes : {unitCount(r.expected, r.unit)}
            </span>
          )}
          {gap !== null && !gap.isZero() && (
            <span className={cn(AFTER_DOT, "font-medium", gap.lt(0) ? "text-warning" : "text-info")}>
              écart {gap.gt(0) ? "+" : "−"}
              {unitCount(gap.abs(), r.unit)}
            </span>
          )}
          <span className={AFTER_DOT} data-count-price>
            {r.lastPrice ?? "aucun prix"}
          </span>
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {pack && (
          <div>
            <p className="mb-1 text-xs uppercase tracking-wider text-muted">{pack}</p>
            <Stepper
              label={`Colis ${r.name}`}
              value={entry.packs}
              onChange={(v) => onChange({ packs: v })}
              invalid={invalid && entry.packs !== "" && !isNum(entry.packs)}
            />
          </div>
        )}
        <div>
          {pack && <p className="mb-1 text-xs uppercase tracking-wider text-muted">+ au détail</p>}
          <Stepper
            label={`Quantité ${r.name}`}
            value={entry.units}
            onChange={(v) => onChange({ units: v })}
            unit={r.unit}
            invalid={invalid && entry.units !== "" && !isNum(entry.units)}
          />
        </div>
        {pack && total !== null && <p className="num pb-3 text-xs text-muted lg:pb-2">= {unitCount(total, r.unit)}</p>}
      </div>
    </li>
  );
});
