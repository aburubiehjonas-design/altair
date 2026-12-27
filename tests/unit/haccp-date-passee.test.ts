import { expect, it } from "vitest";
import { avisDatePassee, dateTapeePassee } from "@/lib/haccp/date-passee";

it("prévient d'une date passée, jamais le jour même ni sans date (tour 149)", () => {
  expect(avisDatePassee("2026-12-26", "2026-12-27")).toMatch(/26\/12\/2026 est déjà passée/);
  for (const d of ["2026-12-27", "2027-01-15", "", null, undefined, "12/12/2026"])
    expect(avisDatePassee(d, "2026-12-27")).toBeNull();
});

it("n'alerte pas pendant que l'année se tape (tour 150)", () => {
  for (const d of ["0002-12-20", "0020-12-20", "0202-12-20", "", null, "2026-12-27"])
    expect(dateTapeePassee(d, "2026-12-27")).toBe(false);
  expect(dateTapeePassee("2026-12-20", "2026-12-27")).toBe(true);
});
