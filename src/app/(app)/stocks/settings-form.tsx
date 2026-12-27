"use client";
import { useActionState } from "react";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { PHONE_CARDS_TROIS } from "@/components/ui/phone-cards";
import { Button, Input } from "@/components/ui/primitives";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { idle, Result } from "./form-result";
import { saveSettingsAction } from "./product-actions";

/** Seuils de stock : minimum, cible et jours de surstock, une ligne par produit. */
export function SettingsForm({
  establishmentId,
  rows,
  compact,
}: {
  establishmentId: string;
  rows: {
    itemId: string;
    name: string;
    unit: string;
    family: string | null;
    minStock: string;
    targetStock: string;
    overstockDays?: string;
  }[];
  compact?: boolean;
}) {
  const withOverstock = !compact && rows.some((r) => r.overstockDays !== undefined);
  const [s, a, p] = useActionState(sansCoupure(saveSettingsAction), idle);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <div className="overflow-x-auto">
        <table className={`w-full text-sm ${compact ? "" : PHONE_CARDS_TROIS}`}>
          <thead className="text-xs font-semibold text-muted">
            <tr>
              {!compact && <th className="py-2 text-left">Produit</th>}
              <th className="text-left">Stock minimum</th>
              <th className="text-left">Stock cible</th>
              {withOverstock && (
                <th
                  className="text-left"
                  title="Jours de couverture au-delà desquels une alerte de surstock est émise. Vide = réglage de l'établissement (Stocks › Rotation)."
                >
                  Surstock (jours)
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.itemId} className="border-t border-border/70">
                {!compact && (
                  <td className="py-2 pr-3 max-md:font-medium">
                    {r.name}
                    {/* Au téléphone, l'unité est dite une fois ici et non sous chaque case (C03-175). */}
                    <span className="ml-2 text-xs text-muted md:hidden">en {r.unit}</span>
                    {r.family && <span className="ml-2 text-xs text-muted">{r.family}</span>}
                  </td>
                )}
                <td className="py-2 pr-3" data-label="Stock minimum">
                  <div className="flex flex-wrap items-center gap-x-2">
                    {/* Ce qui était affiché : seules les lignes changées partent (tour 62). */}
                    <input
                      type="hidden"
                      name={`was:${r.itemId}`}
                      value={JSON.stringify([r.unit, r.minStock, r.targetStock, r.overstockDays ?? ""])}
                    />
                    <Input
                      aria-label={`Stock minimum ${r.name}`}
                      name={`min:${r.itemId}`}
                      defaultValue={r.minStock}
                      inputMode="decimal"
                      className="h-8 w-24 text-right"
                      placeholder="—"
                    />
                    <span className={`text-xs text-muted ${compact ? "" : "max-md:hidden"}`}>{r.unit}</span>
                  </div>
                </td>
                <td className="py-2" data-label="Stock cible">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <Input
                      aria-label={`Stock cible ${r.name}`}
                      name={`target:${r.itemId}`}
                      defaultValue={r.targetStock}
                      inputMode="decimal"
                      className="h-8 w-24 text-right"
                      placeholder="—"
                    />
                    <span className={`text-xs text-muted ${compact ? "" : "max-md:hidden"}`}>{r.unit}</span>
                  </div>
                </td>
                {withOverstock && (
                  <td className="py-2 pl-3" data-label="Surstock (jours)">
                    <Input
                      aria-label={`Surstock ${r.name}`}
                      name={`overstock:${r.itemId}`}
                      defaultValue={r.overstockDays ?? ""}
                      inputMode="numeric"
                      className="h-8 w-20 text-right"
                      placeholder="—"
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button type="submit" size="sm" disabled={p}>
        {p ? "Enregistrement…" : "Enregistrer les seuils"}
      </Button>
      <Result s={s} />
    </form>
  );
}
