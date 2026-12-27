import { expect, it } from "vitest";
import { birthdayNear } from "@/lib/marketing/rules";

it("anniversaire à trois jours près de la réservation, années et 29 février compris (C04-311)", () => {
  expect(birthdayNear("1980-12-28", "2026-12-28")).toBe("2026-12-28");
  expect(birthdayNear("1980-12-25", "2026-12-28")).toBe("2026-12-25");
  expect(birthdayNear("1980-12-24", "2026-12-28")).toBeNull();
  expect(birthdayNear("1980-12-31", "2026-12-28")).toBe("2026-12-31");
  expect(birthdayNear("1980-01-02", "2026-12-30")).toBe("2027-01-02");
  expect(birthdayNear("1980-12-30", "2027-01-01")).toBe("2026-12-30");
  expect(birthdayNear("1980-02-29", "2027-03-01")).toBe("2027-02-28");
  expect(birthdayNear("1980-02-29", "2028-03-01")).toBe("2028-02-29");
  expect(birthdayNear(null, "2026-12-28")).toBeNull();
});
