import { describe, expect, it } from "vitest";
import { compareWithInsee, smicOn } from "@/lib/team/minimum-wage";
import { minimumGaranti } from "@/lib/team/meal-value";

/** Valeurs lues sur l'API BDM de l'INSEE le 21/12/2026 (séries 000822484 et 000822483). */
const SMIC = [
  { period: "2026-09-01", value: "12.31" },
  { period: "2026-10-01", value: "12.31" },
  { period: "2026-11-01", value: "12.31" },
  { period: "2026-12-01", value: "12.51" },
];
const MG = [
  { period: "2026-09-01", value: "4.35" },
  { period: "2026-10-01", value: "4.35" },
  { period: "2026-11-01", value: "4.35" },
  { period: "2026-12-01", value: "4.39" },
];

describe("SMIC et minimum garanti recoupés avec l'INSEE", () => {
  it("les valeurs datées d'ALTAIR concordent avec l'INSEE en décembre 2026", () => {
    const s = compareWithInsee(SMIC, smicOn, "2024-11-01");
    expect(s).toMatchObject({ ok: true, latest: { period: "2026-12-01", insee: "12.51", altair: "12.51" } });
    expect(compareWithInsee(MG, (d) => minimumGaranti(d)?.value ?? null, "2026-01-01").ok).toBe(true);
  });

  it("une revalorisation publiée et absente d'ALTAIR est signalée", () => {
    const r = compareWithInsee([...SMIC, { period: "2027-01-01", value: "12.80" }], smicOn, "2024-11-01");
    expect(r.ok).toBe(false);
    expect(r.mismatches).toEqual([{ period: "2027-01-01", insee: "12.80", altair: "12.51" }]);
  });

  it("aucune lecture : pas « ok » (jamais présenté comme vérifié)", () => {
    expect(compareWithInsee([], smicOn, "2024-11-01")).toEqual({ ok: false, latest: null, mismatches: [] });
  });
});
