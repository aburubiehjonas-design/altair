import { expect, it } from "vitest";
import { avisDatePassee } from "@/lib/haccp/date-passee";

it("prévient d'une date passée, jamais le jour même ni sans date (tour 149)", () => {
  expect(avisDatePassee("2026-12-26", "2026-12-27")).toMatch(/26\/12\/2026 est déjà passée/);
  for (const d of ["2026-12-27", "2027-01-15", "", null, undefined, "12/12/2026"])
    expect(avisDatePassee(d, "2026-12-27")).toBeNull();
});
