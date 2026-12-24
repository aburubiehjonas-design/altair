import { describe, expect, it } from "vitest";
import { toCollect } from "@/app/(app)/finance/factures/clients/state";

const row = (paymentStatus: string, remaining: string | null, amount: string | null) => ({
  paymentStatus,
  remaining,
  amount,
});

describe("factures client : reste à encaisser (C19-100)", () => {
  it("additionne les restes connus et compte à part ceux qu'on ne connaît pas", () => {
    const { total, unknown } = toCollect([
      row("unpaid", null, "120.50"),
      row("partial", "30.25", "100"),
      row("partial", null, "80"),
      row("unpaid", null, null),
      row("paid", "0", "500"),
      row("unknown", null, "900"),
    ]);
    expect(total.toFixed()).toBe("150.75");
    expect(unknown).toBe(2);
  });
});
