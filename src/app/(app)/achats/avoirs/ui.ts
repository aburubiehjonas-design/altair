import type { CreditStatus } from "@/lib/services/finance/credit-requests-commun";

export const creditTone: Record<CreditStatus, "neutral" | "warning" | "info" | "success" | "danger"> = {
  open: "warning",
  sent: "info",
  partial: "warning",
  accepted: "success",
  refused: "danger",
  cancelled: "neutral",
};
