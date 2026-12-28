import { describe, expect, it } from "vitest";
import { decouperPeriode } from "@/lib/haccp/decoupe-periode";
import { addDaysIso } from "@/lib/haccp/kitchen-labels";

describe("dossier HACCP refusé : la période est coupée en morceaux prêts à télécharger (tour 179)", () => {
  it("un an trop chargé : quatre trimestres", () => {
    expect(decouperPeriode({ from: "2026-01-01", to: "2026-12-31" }, "trop")).toEqual([
      { from: "2026-01-01", to: "2026-03-31" },
      { from: "2026-04-01", to: "2026-06-30" },
      { from: "2026-07-01", to: "2026-09-30" },
      { from: "2026-10-01", to: "2026-12-31" },
    ]);
  });
  it("trop longue : un an chacun, et rien si cela ferait plus de 12 dossiers", () => {
    expect(decouperPeriode({ from: "2024-06-15", to: "2026-12-28" }, "longue").map((p) => p.from)).toEqual([
      "2024-06-15",
      "2025-06-15",
      "2026-06-15",
    ]);
    expect(decouperPeriode({ from: "1990-01-01", to: "2026-12-28" }, "longue")).toEqual([]);
  });
  it("ni trou, ni jour en double, toujours plus court, jusqu'au jour seul", () => {
    for (let n = 1; n < 400; n++)
      for (const from of ["2025-11-30", "2026-01-31", "2024-02-29"]) {
        const p = { from, to: addDaysIso(from, n) };
        const m = decouperPeriode(p, "trop");
        expect(m.length).toBeGreaterThan(1);
        expect(m[0]!.from).toBe(p.from);
        expect(m.at(-1)!.to).toBe(p.to);
        m.forEach((x, i) => {
          expect(x.from <= x.to).toBe(true);
          if (i) expect(x.from).toBe(addDaysIso(m[i - 1]!.to, 1));
        });
      }
    expect(decouperPeriode({ from: "2026-12-28", to: "2026-12-28" }, "trop")).toEqual([]);
    expect(decouperPeriode({ from: "2026-12-28", to: "2026-12-01" }, "trop")).toEqual([]);
  });
});
