import { todayParis } from "@/lib/web/scope";

/** État d'une facture client Pennylane pour l'affichage (lot 4). */
type Rec = { paymentStatus: string; dueDate: string | null; raw: unknown };
export type SaleState = "brouillon" | "payee" | "en_retard" | "a_encaisser" | "autre";

export const SALE_STATES: Record<SaleState, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  brouillon: { label: "Brouillon", tone: "neutral" },
  payee: { label: "Payée", tone: "success" },
  en_retard: { label: "En retard", tone: "danger" },
  a_encaisser: { label: "À encaisser", tone: "warning" },
  autre: { label: "Autre", tone: "neutral" },
};

export function saleState(r: Rec, today = todayParis()): SaleState {
  const raw = (r.raw ?? {}) as Record<string, unknown>;
  if (raw.draft === true || raw.status === "draft") return "brouillon";
  if (r.paymentStatus === "paid") return "payee";
  if (r.paymentStatus === "unpaid" || r.paymentStatus === "partial")
    return raw.status === "late" || (r.dueDate && r.dueDate < today) ? "en_retard" : "a_encaisser";
  return "autre";
}
