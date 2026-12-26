/** Défaut réparé : la prochaine visite périodique garde sa date (C05-106). */
import { describe, expect, it } from "vitest";
import { dueAfterRepair } from "@/lib/admin/safety";

describe("prochaine date après un défaut réparé", () => {
  const line = { topic: "electricite", rework: "reserves", last: { nextDueOn: "2027-01-10" } };
  it("garde la date du contrôle périodique", () => {
    expect(dueAfterRepair(line, "2026-09-10")).toBe("2027-01-10");
  });
  it("ne propose rien si la date est passée, sans défaut ouvert, sans date ou pour un « autre contrôle »", () => {
    expect(dueAfterRepair(line, "2027-01-10")).toBe("");
    expect(dueAfterRepair({ ...line, rework: null }, "2026-09-10")).toBe("");
    expect(dueAfterRepair({ ...line, last: { nextDueOn: null } }, "2026-09-10")).toBe("");
    expect(dueAfterRepair({ ...line, topic: "autre" }, "2026-09-10")).toBe("");
    expect(dueAfterRepair(undefined, "2026-09-10")).toBe("");
  });
});
