import { describe, expect, it } from "vitest";
import { dueLabel, dueState } from "@/lib/business-docs/rules";

describe("documents : échéances", () => {
  it("classe une échéance dépassée, proche ou lointaine selon le délai de rappel", () => {
    expect(dueState(null, 30, "2026-11-28")).toEqual({ state: "none", days: null });
    expect(dueState("2026-11-27", 30, "2026-11-28")).toEqual({ state: "expired", days: -1 });
    expect(dueState("2026-11-28", 0, "2026-11-28")).toEqual({ state: "soon", days: 0 });
    expect(dueState("2026-12-28", 30, "2026-11-28")).toEqual({ state: "soon", days: 30 });
    expect(dueState("2026-12-29", 30, "2026-11-28")).toEqual({ state: "ok", days: 31 });
    // Passage à l'heure d'hiver sans effet (dates UTC).
    expect(dueState("2027-03-30", 0, "2027-03-27").days).toBe(3);
  });
  it("formule l'échéance en français", () => {
    expect(dueLabel("expired", -3)).toBe("Échue depuis 3 jours");
    expect(dueLabel("soon", 0)).toBe("Échéance aujourd'hui");
    expect(dueLabel("soon", 1)).toBe("Échéance dans 1 jour");
    expect(dueLabel("none", null)).toBe("Sans échéance");
  });
});
