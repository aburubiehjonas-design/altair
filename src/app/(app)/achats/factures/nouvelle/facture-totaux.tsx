"use client";
/** Saisie d'une facture : TVA par taux, totaux et écart avec le TTC imprimé. */
import { formatEUR } from "@/lib/finance/money";
import { formatVatRate } from "@/lib/finance/format";
import type { Facture } from "./facture-etat";

export function TotauxFacture({ preview }: Pick<Facture, "preview">) {
  return (
    <div className="min-w-[min(16rem,100%)] text-sm" aria-live="polite">
      {preview.ok ? (
        <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-1">
          {preview.t.byRate.map((r) => (
            <div key={r.rate.toString()} className="contents text-muted">
              <dt>
                TVA {formatVatRate(r.rate)} sur {formatEUR(r.ht)}
              </dt>
              <dd className="num text-right">{formatEUR(r.vat)}</dd>
            </div>
          ))}
          <dt className="font-medium">Total HT</dt>
          <dd className="num text-right font-medium">{formatEUR(preview.t.ht)}</dd>
          <dt>Total TVA</dt>
          <dd className="num text-right">{formatEUR(preview.t.vat)}</dd>
          <dt className="font-semibold">Total TTC</dt>
          <dd className="num text-right font-semibold">{formatEUR(preview.t.ttc)}</dd>
        </dl>
      ) : (
        <p className="rounded-xl border border-dashed border-border bg-surface-2/60 px-3 py-2.5 text-meta leading-snug text-muted">
          {preview.error}
        </p>
      )}
      {preview.ok && preview.gap && !preview.gap.isZero() && (
        <p className="mt-2 rounded-xl border border-warning/25 bg-warning/8 px-3 py-2 text-xs text-warning">
          Écart de {formatEUR(preview.gap)} avec le TTC imprimé. Vérifiez les lignes ; l&apos;écart sera conservé et
          signalé si vous enregistrez.
        </p>
      )}
    </div>
  );
}
