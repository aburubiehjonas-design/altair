import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { aMoment } from "@/lib/format/date-heure";
import { periodChips } from "@/lib/format/periode";
import { dureeEcoulee, dureeMinutes, serviceDay } from "@/lib/haccp/service-time";

const page = (p: string) => readFileSync(`src/app/(app)/haccp/${p}/page.tsx`, "utf8");

describe("audit 360° HACCP, tour 22 : la nuit du 31 décembre", () => {
  it("C01-195 : une opération oubliée montre son jour de départ et sa durée en jours", () => {
    const now = new Date("2027-01-01T08:30:00Z");
    expect(aMoment("2027-01-01T07:05:00Z", now)).toBe("à 08:05");
    expect(aMoment("2026-12-24T18:40:00Z", now)).toBe("le 24/12 à 19:40");
    expect(aMoment("2026-12-31T22:50:00Z", new Date("2026-12-31T23:30:00Z"))).toBe("le 31/12 à 23:50");
    expect(dureeEcoulee(47)).toBe("47 min écoulées");
    expect(dureeMinutes(2879)).toBe("47 h 59");
    expect(dureeEcoulee(38 * 1440 + 200)).toBe("38 jours écoulés");
  });
  it("C01-196 : à 0 h 30 le 1er janvier, « Ce mois » et « Cette année » sont encore décembre et 2026", () => {
    const chips = periodChips(serviceDay(new Date("2026-12-31T23:30:00Z")));
    expect(chips.map((c) => `${c.from} ${c.to}`)).toEqual([
      "2026-12-01 2026-12-31",
      "2026-11-01 2026-11-30",
      "2026-12-02 2026-12-31",
      "2026-01-01 2026-12-31",
    ]);
    for (const p of ["historique", "temperatures", "receptions"])
      expect(page(p), p).toContain("today={serviceDay(new Date())}");
  });
  it("C01-197 : après minuit, la vérification d'un thermomètre propose l'équipe du service en cours", () => {
    expect(page("thermometres")).toContain("labelPreparers(s.ctx, est.id, serviceDay(new Date()))");
  });
});
