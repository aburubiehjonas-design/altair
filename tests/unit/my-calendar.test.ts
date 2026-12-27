/** Audit RH v0.610, lot 3 (v0.632) : mon planning dans l'agenda du téléphone (.ics). */
import { describe, expect, it } from "vitest";
import { shiftsToIcs } from "@/lib/team/my-calendar";
import { shiftInstants } from "@/lib/team/planning";

const base = { team: "Cuisine", tag: null, place: null };

describe("fichier .ics de mon planning", () => {
  it("heures de Paris converties en UTC (hiver +1, été +2), nuit = lendemain", () => {
    expect(shiftInstants("2027-01-12", "10:00", "15:00").start.toISOString()).toBe("2027-01-12T09:00:00.000Z");
    expect(shiftInstants("2027-07-12", "10:00", "15:00").start.toISOString()).toBe("2027-07-12T08:00:00.000Z");
    const n = shiftInstants("2027-01-12", "19:00", "01:30");
    expect(n.end.toISOString()).toBe("2027-01-13T00:30:00.000Z");
    // Nuit du passage à l'heure d'été (28/03/2027) : 22:00 → 06:00 = 7 h réelles.
    const dst = shiftInstants("2027-03-27", "22:00", "06:00");
    expect((dst.end.getTime() - dst.start.getTime()) / 3_600_000).toBe(7);
  });

  it("un événement par shift, UID stable, rappel 1 h avant, prêt nommé, lignes ≤ 75 octets", () => {
    const ics = shiftsToIcs(
      [
        { id: "s1", date: "2027-01-12", startTime: "10:00", endTime: "15:00", ...base },
        {
          id: "s2",
          date: "2027-01-13",
          startTime: "18:00",
          endTime: "23:00",
          team: "Salle",
          tag: "Fermeture",
          place: "Le Bistrot des Halles, rue Montorgueil, une adresse vraiment très longue",
          loan: true,
        },
      ],
      { stamp: new Date("2027-01-10T08:00:00Z"), home: "Resto A1" },
    );
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain("UID:shift-s1@altair");
    expect(ics).toContain("DTSTART:20270112T090000Z");
    expect(ics).toContain("DTEND:20270112T140000Z");
    expect(ics).toContain("TRIGGER:-PT1H");
    expect(ics).toContain("LOCATION:Resto A1");
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("SUMMARY:Travail : Salle (Fermeture) · prêt au Bistrot des Halles\\, rue Montorgueil");
    for (const l of ics.split("\r\n")) expect(Buffer.byteLength(l)).toBeLessThanOrEqual(75);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
});
