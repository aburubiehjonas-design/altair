"use client";
import { HolidayDelivery } from "./holiday-delivery";
import { pluriel } from "@/lib/format/pluriel";
import { Check } from "lucide-react";
import { Badge, Button, Input, Label } from "@/components/ui/primitives";
import { formatEUR } from "@/lib/finance";
import { Result } from "./formulaire-commun";
import { type Reception } from "./reception-etat";

/** Températures relevées, ou encore à relever. */
export function ReceptionTemperatureNotice({ r }: { r: Reception }) {
  const { cold, measured, unsure } = r;
  return (
    <>
      {measured > 0 && cold.length + unsure.length === 0 && (
        <p className="text-sm font-medium text-success" role="status" data-reception-measured>
          <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" />{" "}
          {pluriel(measured, "température relevée", "températures relevées")}
        </p>
      )}
      {cold.length + unsure.length > 0 && (
        <div
          className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-surface-2/60 px-4 py-3 text-sm"
          data-reception-haccp
        >
          <p className="min-w-[min(15rem,100%)] flex-1 text-muted">
            <span className="font-medium text-fg">Températures HACCP</span> :{" "}
            {cold.length > 0 &&
              `relevez ${cold.length > 1 ? `celles des ${cold.length} produits frais ou surgelés` : "celle du produit frais ou surgelé"}. `}
            {unsure.length > 0 && (
              <span data-reception-doubt>
                {unsure.length > 3 ? `${unsure.length} produits non reconnus` : unsure.map((l) => l.name).join(", ")} :
                relevez aussi la température si c&apos;est un produit frais.{" "}
              </span>
            )}
            Tout va directement au registre des contrôles à réception.
          </p>
        </div>
      )}
    </>
  );
}

/** Produits manquants : livrés plus tard (reliquat) ou perdus. */
export function ReceptionBackorder({ r, today }: { r: Reception; today: string }) {
  const { backorder, backorderDate, missingLines, setBackorder, setBackorderDate } = r;
  return (
    <div className="rounded-xl border border-warning/40 bg-warning/8 px-4 py-3" data-backorder-choice>
      <label className="flex items-start gap-3 text-sm font-medium text-fg">
        <input
          type="checkbox"
          name="backorder"
          value="1"
          checked={backorder}
          onChange={(e) => setBackorder(e.target.checked)}
          className="mt-0.5 h-5 w-5 accent-[var(--color-accent)]"
        />
        <span>
          Le manquant arrivera plus tard ({missingLines.length} produit{missingLines.length > 1 ? "s" : ""})
          <span className="block text-xs font-normal text-muted">
            ALTAIR crée un reliquat : un bon « envoyée » pour le reste, déjà compté « en livraison ». Sinon, le manquant
            est considéré comme perdu (demande d&apos;avoir possible).
          </span>
        </span>
      </label>
      {backorder && (
        <div className="mt-2 pl-8">
          <Label htmlFor="r-bo-date">Livraison du reliquat prévue le</Label>
          <Input
            id="r-bo-date"
            type="date"
            name="backorderDate"
            min={today}
            value={backorderDate}
            onChange={(e) => setBackorderDate(e.target.value)}
            className="h-11 w-44! lg:h-9"
          />
          <HolidayDelivery date={backorderDate} />
          <p className="mt-1 text-xs text-muted">Sans date : le prochain jour de livraison du fournisseur.</p>
        </div>
      )}
    </div>
  );
}

/** Total livré, écart avec la commande et validation. */
export function ReceptionBar({ r }: { r: Reception }) {
  const { s, p, anyGap, lines, totals, tooWarm, total, visual } = r;
  const allToConfirm = totals.toConfirm > 0 && totals.ordered.isZero();
  return (
    <>
      {/* Écran bas (petit téléphone, paysage) : la barre prenait la moitié de l'écran et cachait les produits ; elle suit la page. */}
      <div className="sticky bottom-[var(--tabbar-h)] [@media(max-height:640px)]:static z-10 -mx-4 border-t border-border bg-surface/95 px-4 py-3 sm:-mx-6 sm:px-6 backdrop-blur">
        <Result s={s} className="mb-3" />
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p className="text-sm">
            Livré : <span className="num font-semibold">{formatEUR(total)}</span> HT{" "}
            <span className="text-muted">
              · commandé {allToConfirm ? "à un prix à confirmer" : formatEUR(totals.ordered)}
              {!allToConfirm &&
                totals.toConfirm > 0 &&
                `, hors ${pluriel(totals.toConfirm, "produit")} au prix à confirmer`}
            </span>
            {!totals.gap.isZero() && (
              <Badge tone="warning" className="ml-2">
                écart {formatEUR(totals.gap)}
              </Badge>
            )}
            {totals.stillUnknown > 0 && (
              <span className="block text-xs text-warning">
                {pluriel(totals.stillUnknown, "produit livré", "produits livrés")} sans prix :{" "}
                {totals.stillUnknown > 1 ? "touchez chaque produit pour noter le prix" : "touchez-le pour noter celui"}{" "}
                du bon de livraison.
              </span>
            )}
          </p>
          <Button type="submit" disabled={p} className="w-full sm:w-auto" data-reception-submit>
            {p
              ? "Enregistrement…"
              : anyGap || visual === "ko" || lines.some((l) => tooWarm(l))
                ? "Valider la réception"
                : "Tout est conforme"}
          </Button>
        </div>
      </div>
    </>
  );
}
