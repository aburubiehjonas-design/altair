import { describe, expect, it } from "vitest";
import { contextSummary, parseInseeSdmx, parseMeteoCsv, pickMeteoResource, weatherLabel } from "@/lib/context/parsers";

const CSV = [
  "NUM_POSTE;NOM_USUEL;LAT;LON;ALTI;AAAAMMJJ;RR;QRR;TN;QTN;HTN;QHTN;TX;QTX",
  "75107005;PARIS-LUXEMBOURG;48.84;2.33;46;20261110;0.0;1;5.1;1;;;12.0;1",
  "75114001;PARIS-MONTSOURIS;48.82;2.33;75;20261110;3.4;1;6.2;1;;;11.8;1",
  "75114001;PARIS-MONTSOURIS;48.82;2.33;75;20261111;;;4,0;1;;;9.5;1",
  "75114001;PARIS-MONTSOURIS;48.82;2.33;75;20241111;0.2;1;1.0;1;;;8.0;1",
].join("\n");

describe("données publiques de contexte", () => {
  it("lit les observations mensuelles SDMX de l'INSEE ; valeur absente = Donnée manquante", () => {
    const xml = `<message:StructureSpecificData><Series IDBANK="010599005"><Obs TIME_PERIOD="2026-09" OBS_VALUE="84.1" OBS_STATUS="A"/><Obs TIME_PERIOD="2026-08" OBS_VALUE="NaN" OBS_STATUS="O"/><Obs TIME_PERIOD="2026" OBS_VALUE="80"/></Series></message:StructureSpecificData>`;
    expect(parseInseeSdmx(xml)).toEqual([
      { period: "2026-08-01", value: null },
      { period: "2026-09-01", value: "84.1" },
    ]);
  });

  it("lit la station Paris-Montsouris dans le fichier du département, virgule et cases vides tolérées", () => {
    const d = parseMeteoCsv(CSV, "75114001", "2026-01-01");
    expect(d).toEqual([
      { date: "2026-11-10", rainMm: "3.4", tMin: "6.2", tMax: "11.8", station: "75114001" },
      { date: "2026-11-11", rainMm: null, tMin: "4.0", tMax: "9.5", station: "75114001" },
    ]);
    expect(parseMeteoCsv(CSV, "99999999", "2026-11-10")[0]!.station).toBe("75107005");
    expect(parseMeteoCsv("", "x")).toEqual([]);
  });

  it("choisit le fichier quotidien le plus récent du département 75", () => {
    expect(
      pickMeteoResource([
        { title: "QUOT_departement_75_periode_1950-2024_RR-T-Vent", url: "https://x/a.csv.gz" },
        { title: "QUOT_departement_75_periode_2025-2026_RR-T-Vent", url: "https://x/b.csv.gz" },
        { title: "QUOT_departement_75_periode_2025-2026_autres-parametres", url: "https://x/c.csv.gz" },
        { title: "QUOT_departement_76_periode_2025-2026_RR-T-Vent", url: "https://x/d.csv.gz" },
      ]),
    ).toBe("https://x/b.csv.gz");
    expect(pickMeteoResource([{ title: "autre", url: "https://x" }])).toBeNull();
  });

  it("libellé et résumé de période", () => {
    expect(weatherLabel({ tMax: "11.8", rainMm: "3.4" })).toBe("12° · pluie 3,4 mm");
    expect(weatherLabel({ tMax: "9.5", rainMm: "0.2" })).toBe("10° · sec");
    expect(weatherLabel(undefined)).toBeNull();
    const w = new Map([
      ["2026-11-10", { tMax: "11.8", rainMm: "3.4" }],
      ["2026-11-11", { tMax: "9.5", rainMm: null }],
    ]);
    const s = contextSummary(w, new Map([["2026-10", "81.000"]]), { from: "2026-10-30", to: "2026-11-11" });
    expect(s).toEqual({
      knownDays: 2,
      avgMaxTemp: "10.7",
      rainyDays: 1,
      months: [
        { month: "2026-10", occupancyPct: "81.000" },
        { month: "2026-11", occupancyPct: null },
      ],
    });
  });
});
