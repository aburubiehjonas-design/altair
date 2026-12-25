import { describe, expect, it } from "vitest";
import { periodStarts } from "@/lib/services/platform/db-cube";

describe("tranches du tableau croisé (C12-012)", () => {
  it("les mois et les jours commencent à minuit à Paris, changement d'heure compris", () => {
    expect(periodStarts("2026-10-01", "2026-12-25", "mois")).toEqual([
      "2026-09-30T22:00:00.000Z",
      "2026-10-31T23:00:00.000Z",
      "2026-11-30T23:00:00.000Z",
    ]);
    const jours = periodStarts("2026-10-01", "2026-10-31", "jour");
    expect(jours).toHaveLength(31);
    expect(jours.slice(23, 26)).toEqual([
      "2026-10-23T22:00:00.000Z",
      "2026-10-24T22:00:00.000Z",
      "2026-10-25T23:00:00.000Z",
    ]);
    expect(periodStarts("2026-12-01", "2027-01-02", "mois").at(-1)).toBe("2026-12-31T23:00:00.000Z");
  });
});
