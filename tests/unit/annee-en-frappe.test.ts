import { describe, expect, it } from "vitest";
import { publicHolidayOn } from "@/lib/forecast/calendar";
import { holidayDeliveryWarning } from "@/lib/purchasing/holiday-delivery";

// Appli Commande, tour 127 : taper « 2026 » au clavier passe par 0002, 0020 puis 0202.
describe("date dont l'année est en cours de frappe", () => {
  it("ne fait jamais planter la recherche d'un jour férié", () => {
    for (const d of ["0000-12-25", "0002-12-25", "0020-12-25", "0202-12-25", "", "abcd-01-01"]) {
      expect(publicHolidayOn(d)).toBeNull();
      expect(holidayDeliveryWarning(d)).toBeNull();
    }
    expect(publicHolidayOn("2026-12-25")).toBe("Noël");
    expect(holidayDeliveryWarning("2026-12-25")).toMatch(/Jour férié \(Noël\)/);
  });
});
