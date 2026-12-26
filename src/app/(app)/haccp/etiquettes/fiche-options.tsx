"use client";
/** Étiquette à vérifier : jour, quantité, lot et date d'origine. */
import { Input, Label } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { ORIGINAL_DATE_KINDS, labelStartTitle } from "@/lib/haccp/kitchen-labels";
import { fromItems } from "./etiquette-commun";
import type { FicheEtiquette, FicheProps } from "./fiche-etat";

const big = "h-12 text-base";

export function OptionsEtiquette({ f, kind, today }: { f: FicheEtiquette } & Pick<FicheProps, "kind" | "today">) {
  const { day, setDay, originalDlc, setOriginalDlc, dateKind, setDateKind, more, setMore, originPassed } = f;
  return (
    <details open={more} onToggle={(e) => setMore((e.target as HTMLDetailsElement).open)} className="text-sm">
      <summary className="cursor-pointer text-meta font-medium text-muted">
        Plus d&apos;options (date,{" "}
        {kind === "ouverture"
          ? "DLC ou DDM d'origine, lot fournisseur"
          : kind === "decongelation"
            ? "quantité, date d'origine, lot"
            : "quantité"}
        )
      </summary>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="lb-day">{labelStartTitle(kind)}</Label>
          <Input
            id="lb-day"
            name="day"
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
            max={today}
            className={big}
          />
        </div>
        {fromItems(kind) ? (
          <>
            {kind === "decongelation" && (
              <div>
                <Label htmlFor="lb-qty">Quantité</Label>
                <Input id="lb-qty" name="quantity" maxLength={40} className={big} placeholder="Ex. 2 kg" />
              </div>
            )}
            <div className="col-span-2">
              <Label htmlFor="lb-slot">Lot fournisseur</Label>
              <Input id="lb-slot" name="supplierLot" maxLength={60} className={big} placeholder="facultatif" />
            </div>
          </>
        ) : kind === "production" ? (
          <div>
            <Label htmlFor="lb-qty">Quantité</Label>
            <Input id="lb-qty" name="quantity" maxLength={40} className={big} placeholder="Ex. 2 L" />
          </div>
        ) : null}
        {fromItems(kind) && (
          <div data-label-origin className="col-span-2">
            <p className="mb-1 text-sm font-medium">Date sur l&apos;emballage d&apos;origine</p>
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-surface-2 p-1"
                role="group"
                aria-label="Nature de la date d'origine"
              >
                {ORIGINAL_DATE_KINDS.map((d) => (
                  <button
                    key={d.code}
                    type="button"
                    onClick={() => setDateKind(d.code)}
                    aria-pressed={dateKind === d.code}
                    title={d.long}
                    className={cn(
                      "min-h-10 min-w-16 rounded-lg px-3 text-sm font-bold touch-manipulation",
                      dateKind === d.code ? "bg-surface text-fg shadow-xs" : "text-muted",
                    )}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
              <input type="hidden" name="originalDateKind" value={dateKind} />
              <Input
                aria-label={dateKind === "ddm" ? "DDM d'origine" : "DLC d'origine"}
                name="originalDlc"
                type="date"
                value={originalDlc}
                onChange={(e) => setOriginalDlc(e.target.value)}
                className="h-11 w-auto text-base"
              />
            </div>
            {originPassed && (
              <p className="mt-1 text-xs font-semibold text-danger">
                {dateKind === "ddm" ? "DDM passée : vérifier l'aspect" : "DLC passée : ne pas utiliser"}
              </p>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
