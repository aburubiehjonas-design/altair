import { Money } from "@/lib/finance";
import { isCreditNote } from "@/lib/pennylane/categories";
import { cancelledInPennylane } from "@/lib/pennylane/client";
import { todayParis } from "@/lib/web/scope";

/** État d'une facture client Pennylane pour l'affichage (lot 4). */
type Rec = { amount?: string | null; paymentStatus: string; dueDate: string | null; raw: unknown };
export type SaleState = "brouillon" | "payee" | "en_retard" | "a_encaisser" | "a_rendre" | "annulee" | "autre";

export const SALE_STATES: Record<SaleState, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  brouillon: { label: "Brouillon", tone: "neutral" },
  payee: { label: "Payée", tone: "success" },
  en_retard: { label: "En retard", tone: "danger" },
  a_encaisser: { label: "À encaisser", tone: "warning" },
  a_rendre: { label: "À rendre", tone: "warning" },
  annulee: { label: "Annulée", tone: "neutral" },
  autre: { label: "Autre", tone: "neutral" },
};

/**
 * Reste à encaisser : somme des restes connus, et nombre de factures dont le reste est inconnu (pas de montant, ou payée en
 * partie sans que Pennylane dise combien). Elles étaient comptées 0 € ou en entier (C19-100).
 */
export function toCollect(rows: { paymentStatus: string; remaining: string | null; amount: string | null }[]) {
  let total = Money.zero(),
    unknown = 0;
  for (const r of rows) {
    if (r.paymentStatus !== "unpaid" && r.paymentStatus !== "partial") continue;
    const left = r.remaining ?? (r.paymentStatus === "unpaid" ? r.amount : null);
    if (left === null) unknown++;
    else total = total.add(Money.of(left));
  }
  return { total, unknown };
}

export function saleState(r: Rec, today = todayParis()): SaleState {
  const raw = (r.raw ?? {}) as Record<string, unknown>;
  // Annulée ou archivée dans Pennylane : aucun geste possible (C19-188).
  if (cancelledInPennylane(raw)) return "annulee";
  if (raw.draft === true || raw.status === "draft") return "brouillon";
  if (r.paymentStatus === "paid") return "payee";
  if (r.paymentStatus === "unpaid" || r.paymentStatus === "partial") {
    // Un avoir client est une somme à rendre, jamais une facture en retard.
    if (r.amount && isCreditNote(raw, r.amount)) return "a_rendre";
    return raw.status === "late" || (r.dueDate && r.dueDate < today) ? "en_retard" : "a_encaisser";
  }
  return "autre";
}
