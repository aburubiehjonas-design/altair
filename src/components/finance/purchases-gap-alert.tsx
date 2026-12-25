import { Alert } from "@/components/ui/primitives";
import { Money, formatEUR } from "@/lib/finance";
import type { PurchasesGap } from "@/lib/finance/purchases-check";

/** Factures d'achat sans doute en retard (C-02, C19-233) : dit en haut de la page, jamais corrigé à la place du restaurant. */
export function PurchasesGapAlert({ gap }: { gap: PurchasesGap | null }) {
  if (!gap) return null;
  return (
    <div className="mb-4" data-purchases-gap>
      <Alert tone="warning" title="Achats sans doute incomplets : le résultat est trop beau">
        Achats à {gap.currentPct.replace(".", ",")} % du CA, contre {gap.usualPct.replace(".", ",")} % l&apos;an dernier
        sur la même période. Des factures d&apos;achat ne sont pas encore arrivées. Avec la part habituelle, il
        manquerait environ {formatEUR(Money.of(gap.missingHt))} HT d&apos;achats (estimation).
      </Alert>
    </div>
  );
}
