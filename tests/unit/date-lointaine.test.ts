import { describe, expect, it } from "vitest";
import { jourTropLoin, publicationTropLoin } from "@/lib/format/date-lointaine";

describe("année mal choisie (tour 157)", () => {
  const now = new Date("2026-12-28T10:00:00Z");
  it("une publication part dans l'année", () => {
    expect(publicationTropLoin(new Date("2027-12-28T10:00:00Z"), now)).toBe(false);
    expect(publicationTropLoin(new Date("2027-12-31T10:00:00Z"), now)).toBe(true);
    expect(publicationTropLoin(new Date("2036-12-28T10:00:00Z"), now)).toBe(true);
  });
  it("une réservation ou une fermeture, dans les deux ans", () => {
    expect(jourTropLoin("2028-12-28", now)).toBe(false);
    expect(jourTropLoin("2036-12-28", now)).toBe(true);
  });
});
