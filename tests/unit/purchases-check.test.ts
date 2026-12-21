import { describe, expect, it } from "vitest";
import { purchasesGap } from "@/lib/finance/purchases-check";

describe("purchasesGap (C-02)", () => {
  it("signale des achats sous la moitié de la part habituelle", () => {
    expect(
      purchasesGap(
        { purchasesHt: "18245.37", revenueHt: "171040.04" },
        { purchasesHt: "55061.73", revenueHt: "157833.73" },
      ),
    ).toEqual({ currentPct: "10.7", usualPct: "34.9", missingHt: "41423.50" });
  });
  it("ne dit rien quand la part est normale, sans référence ou sans achats habituels", () => {
    expect(purchasesGap({ purchasesHt: "30", revenueHt: "100" }, { purchasesHt: "33", revenueHt: "100" })).toBeNull();
    expect(purchasesGap({ purchasesHt: "1", revenueHt: "100" }, { purchasesHt: null, revenueHt: "100" })).toBeNull();
    expect(purchasesGap({ purchasesHt: "1", revenueHt: "100" }, { purchasesHt: "5", revenueHt: "100" })).toBeNull();
    expect(purchasesGap({ purchasesHt: "1", revenueHt: "0" }, { purchasesHt: "30", revenueHt: "100" })).toBeNull();
  });
});
