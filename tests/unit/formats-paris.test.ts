/** Formats de date partagés (audit vitesse 360°, lot 7) : même texte qu'un format créé à chaque appel, été comme hiver. */
import { describe, expect, it } from "vitest";
import { fmtDateTime, fmtTime, frDate, jourParis } from "@/lib/format/date-heure";

describe("formats de date à Paris", () => {
  it.each([
    ["2026-07-14T22:30:00Z", "2026-07-15", "15/07/2026", "15/07/2026 00:30", "00:30"],
    ["2026-12-31T23:15:00Z", "2027-01-01", "01/01/2027", "01/01/2027 00:15", "00:15"],
    ["2026-03-29T00:59:00Z", "2026-03-29", "29/03/2026", "29/03/2026 01:59", "01:59"],
  ])("%s", (iso, jour, fr, complet, heure) => {
    const d = new Date(iso);
    expect([jourParis(d), frDate(d), fmtDateTime(d), fmtTime(d)]).toEqual([jour, fr, complet, heure]);
    expect(jourParis(d)).toBe(d.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }));
  });

  it("une date invalide ne fait pas tomber la page", () => {
    expect(frDate(new Date("x"))).toBe("Invalid Date");
  });
});
