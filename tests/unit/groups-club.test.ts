/** Groupes du Club des restaurants : montants, dates, heures, différences entre deux lectures, couverts du planning. Exemples fictifs. */
import { describe, expect, it } from "vitest";
import { clubGroupSchema, computedTotal, coversByDay, diffGroups, parseClubAmount, parseClubDate, parseClubService, parseClubTime, planGroup, totalMismatch } from "@/lib/groups/club";

const base = clubGroupSchema.parse({ externalRef: "EX-1", day: "2026-12-16", time: "11:45", service: "dejeuner", state: "confirmee", pax: 44, freePax: 2,
  agency: "Agence Exemple", groupName: "Groupe Alpha", menu: "Entrée · Plat · Dessert", pricePerPax: "34.00", totalTtc: "1428.00",
  arrivals: [{ pax: 24, arrival: "11:45", departure: "13:15" }, { pax: 20, arrival: "12:15", departure: "13:30" }] });

describe("lecture des valeurs du Club", () => {
  it("montants français et anglais, sans flottant", () => {
    expect(parseClubAmount("1 428,00 €")).toBe("1428.00");
    expect(parseClubAmount("1,428.00 €")).toBe("1428.00");
    expect(parseClubAmount("34.00 €")).toBe("34.00");
    expect(parseClubAmount("21 467,30 €")).toBe("21467.30");
    expect(parseClubAmount("0.00 €")).toBe("0.00");
    expect(parseClubAmount("999")).toBe("999.00");
    expect(parseClubAmount("")).toBeNull();
    expect(parseClubAmount("abc")).toBeNull();
  });
  it("dates du planning, de la fiche et des mises à jour", () => {
    expect(parseClubDate("16-Dec-2026 – Mer")).toBe("2026-12-16");
    expect(parseClubDate("04-Fev-2027")).toBe("2027-02-04");
    expect(parseClubDate("28-Avr-2027")).toBe("2027-04-28");
    expect(parseClubDate("MAJ le 15/12/26")).toBe("2026-12-15");
    expect(parseClubDate("mercredi 16 décembre 2026")).toBe("2026-12-16");
    expect(parseClubDate("31-Fev-2027")).toBeNull();
  });
  it("heures et service", () => {
    expect(parseClubTime("11H45")).toBe("11:45");
    expect(parseClubTime("19H00")).toBe("19:00");
    expect(parseClubTime("12h")).toBe("12:00");
    expect(parseClubTime("25H00")).toBeNull();
    expect(parseClubService("DEJEUNER", "11:45")).toBe("dejeuner");
    expect(parseClubService("DINER", "19:00")).toBe("diner");
    expect(parseClubService(null, "20:00")).toBe("diner");
  });
});

describe("total et différences", () => {
  it("recalcule le total des personnes facturées et repère un écart", () => {
    expect(computedTotal(base)?.toFixed()).toBe("1428.00");
    expect(totalMismatch(base)).toBe(false);
    expect(totalMismatch({ ...base, totalTtc: "1400.00" })).toBe(true);
    expect(computedTotal({ ...base, pricePerPax: null })).toBeNull();
  });
  it("note seulement ce qui change, montants comparés en décimal", () => {
    expect(diffGroups(base, { ...base, pricePerPax: "34.0000" })).toEqual([]);
    const ch = diffGroups(base, { ...base, pax: 46, menu: "Entrée · Plat · Dessert · Café" });
    expect(ch.map((c) => c.field)).toEqual(["pax", "menu"]);
    expect(ch[0]).toMatchObject({ label: "Personnes", before: "44", after: "46" });
  });
  it("création, modification, annulation, reprise, rien", () => {
    expect(planGroup(null, base).kind).toBe("create");
    expect(planGroup(base, base).kind).toBe("unchanged");
    expect(planGroup(base, { ...base, time: "12:00" }).kind).toBe("update");
    expect(planGroup(base, { ...base, state: "annulee" }).kind).toBe("cancel");
    expect(planGroup({ ...base, state: "annulee" }, base).kind).toBe("restore");
  });
  it("couverts par jour et service, annulés exclus", () => {
    const m = coversByDay([base, { ...base, service: "diner", pax: 10, childPax: 2 }, { ...base, state: "annulee", pax: 99 }, { ...base, day: "2026-12-17", pax: 6 }]);
    expect(m.get("2026-12-16")).toEqual({ midi: 44, soir: 12, groups: 2 });
    expect(m.get("2026-12-17")).toEqual({ midi: 6, soir: 0, groups: 1 });
  });
  it("refuse une ligne mal formée", () => {
    expect(clubGroupSchema.safeParse({ ...base, time: "25:00" }).success).toBe(false);
    expect(clubGroupSchema.safeParse({ ...base, pricePerPax: "34,5" }).success).toBe(false);
  });
});
