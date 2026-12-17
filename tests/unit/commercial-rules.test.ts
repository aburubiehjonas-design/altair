import { describe, expect, it } from "vitest";
import { isDue, isOverdue, pipelineStats, stageAfterQuote, stageLabel } from "@/lib/commercial/rules";

describe("commercial : règles", () => {
  it("relances : en retard, dues, jamais sur une demande close", () => {
    expect(isOverdue({ stage: "contacte", nextActionOn: "2026-11-28" }, "2026-11-29")).toBe(true);
    expect(isOverdue({ stage: "contacte", nextActionOn: "2026-11-29" }, "2026-11-29")).toBe(false);
    expect(isDue({ stage: "contacte", nextActionOn: "2026-11-29" }, "2026-11-29")).toBe(true);
    expect(isDue({ stage: "gagne", nextActionOn: "2026-11-01" }, "2026-11-29")).toBe(false);
    expect(isDue({ stage: "nouveau", nextActionOn: null }, "2026-11-29")).toBe(false);
  });

  it("le devis fait avancer la demande, jamais reculer", () => {
    expect(stageAfterQuote("nouveau", "sent")).toBe("devis");
    expect(stageAfterQuote("negociation", "sent")).toBeNull();
    expect(stageAfterQuote("devis", "accepted")).toBe("gagne");
    expect(stageAfterQuote("devis", "refused")).toBe("negociation");
    expect(stageAfterQuote("perdu", "accepted")).toBeNull();
    expect(stageAfterQuote("gagne", "refused")).toBeNull();
    expect(stageLabel("negociation")).toBe("En discussion");
  });

  it("indicateurs : transformation, signé, en attente ; budgets à part", () => {
    const s = pipelineStats([
      {
        stage: "gagne",
        closedAt: new Date(),
        budgetTtc: null,
        quotes: [
          { status: "accepte", totalTtc: "1500.50" },
          { status: "refuse", totalTtc: "2000.00" },
        ],
      },
      { stage: "perdu", closedAt: new Date(), budgetTtc: "900.00", quotes: [] },
      { stage: "devis", closedAt: null, budgetTtc: "5000.00", quotes: [{ status: "envoye", totalTtc: "1200.10" }] },
      { stage: "nouveau", closedAt: null, budgetTtc: "800.00", quotes: [] },
    ]);
    expect(s).toMatchObject({
      openCount: 2,
      wonCount: 1,
      lostCount: 1,
      conversionPct: 50,
      wonTtc: "1500.50",
      openQuotedTtc: "1200.10",
      openBudgetTtc: "800.00",
    });
    expect(pipelineStats([]).conversionPct).toBeNull();
  });
});
