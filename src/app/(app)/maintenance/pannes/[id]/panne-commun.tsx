/** Fiche d'une panne : types, dates et montants communs (voir `page.tsx`). */
import { issueRepairs } from "@/lib/services/compliance/maintenance-repairs";
import { pdfAmounts } from "@/lib/maintenance/rules";
import { Money, formatEUR } from "@/lib/finance";

export const fr = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "date inconnue");
export const amounts = (ht: string | null, ttc: string | null) =>
  [ht && `${formatEUR(Money.of(ht))} HT`, ttc && `${formatEUR(Money.of(ttc))} TTC`].filter(Boolean).join(" · ") ||
  "Donnée manquante";

/** Le montant saisi n'est pas celui du PDF joint : dit avant de valider un devis ou de payer. */
export function PdfGap({ kept, read }: { kept: Parameters<typeof pdfAmounts>[0]; read: unknown }) {
  const gap = pdfAmounts(kept, read);
  if (!gap || gap === "lus") return null;
  return (
    <p className="text-xs text-warning" data-pdf-gap>
      Montant saisi différent du PDF, qui indique {amounts(gap.ht, gap.ttc)}. Vérifiez-le.
    </p>
  );
}

export type Panne = Awaited<ReturnType<typeof issueRepairs>>;
