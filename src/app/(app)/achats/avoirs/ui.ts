import type { CreditStatus } from "@/lib/services/finance/credit-requests";

export const creditTone: Record<CreditStatus, "neutral" | "warning" | "info" | "success" | "danger"> = {
  open: "warning",
  sent: "info",
  accepted: "success",
  refused: "danger",
  cancelled: "neutral",
};
