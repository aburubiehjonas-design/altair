import { describe, expect, it } from "vitest";
import { trend90 } from "@/lib/reputation/figures";
import { serviceWhen } from "@/lib/reservations/rules";
import { closedRanges } from "@/lib/reservations/closed-ranges";

const x = (id: string, day: string, o: Partial<{ note: string; service: string; closed: boolean }> = {}) => ({
  id,
  day,
  closed: true,
  capacity: null,
  note: null as string | null,
  service: null as string | null,
  ...o,
});
const shown = (rows: ReturnType<typeof x>[]) => closedRanges(rows).map((r) => [r.from, r.to, r.rows.length]);

describe("jours fermés à la réservation : une ligne par période", () => {
  it("les congés qui se suivent ne font qu'une ligne, même en changeant d'année", () => {
    expect(shown([x("a", "2026-12-30"), x("b", "2026-12-31"), x("c", "2027-01-01")])).toEqual([
      ["2026-12-30", "2027-01-01", 3],
    ]);
  });
  it("un jour manquant, une autre raison ou un autre service font une autre ligne", () => {
    expect(
      shown([
        x("a", "2027-02-01", { note: "Congés" }),
        x("b", "2027-02-02", { note: "Congés" }),
        x("c", "2027-02-04", { note: "Congés" }),
        x("d", "2027-02-02", { note: "Mariage", service: "Soir" }),
      ]),
    ).toEqual([
      ["2027-02-01", "2027-02-02", 2],
      ["2027-02-02", "2027-02-02", 1],
      ["2027-02-04", "2027-02-04", 1],
    ]);
  });
});

describe("note des 90 derniers jours", () => {
  const note = (average90: string | null, averagePrevious90: string | null) =>
    trend90({ average90, averagePrevious90 });
  it("dit la hausse, la baisse et la même note", () => {
    expect(note("4.6", "4.3")).toEqual({ tone: "hausse", text: "+0,3 par rapport aux 90 jours d'avant" });
    expect(note("3.9", "5.0")).toEqual({ tone: "baisse", text: "−1,1 par rapport aux 90 jours d'avant" });
    expect(note("4.6", "4.6")).toEqual({ tone: "stable", text: "Même note que les 90 jours d'avant" });
    expect(note("4.6", null)).toBeNull();
  });
});

describe("quand un service prend des clients", () => {
  const when = (weekdays: number[], firstTime = "12:00", lastTime = "14:15") =>
    serviceWhen({ weekdays, firstTime, lastTime }).replace(/\u00a0/g, " ");
  it("jours et heures en clair", () => {
    expect(when([1, 2, 3, 4, 5, 6, 7])).toBe("tous les jours, de 12 h à 14 h 15");
    expect(when([6, 2, 3, 4, 5])).toBe("du mar. au sam., de 12 h à 14 h 15");
    expect(when([5, 1, 6], "19:30", "00:00")).toBe("lun. ven. sam., de 19 h 30 à 0 h");
    expect(when([7])).toBe("dim., de 12 h à 14 h 15");
  });
});
