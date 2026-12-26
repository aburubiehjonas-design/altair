import { describe, expect, it } from "vitest";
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
