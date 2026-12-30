// Audit 360°, chantier 11, tour 66 : la signature du mois partait seule sur une page qui ne disait pas de qui elle était.
import { extractText, getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";
import { renderPresenceSheetPdf, type PresencePdfInput } from "@/lib/team/presence-sheet-pdf";

const row = (name: string, days: number): PresencePdfInput["rows"][number] => ({
  employee: { name, team: "Salle" },
  days: Array.from({ length: days }, (_, i) => ({
    date: `2026-12-${String((i % 31) + 1).padStart(2, "0")}`,
    planned: [{ start: "10:00", end: "14:30", breakMinutes: 0 }],
    absences: [],
    arrival: null,
    departure: null,
    plannedMin: 270,
    workedMin: 270,
    breakMin: 0,
    validated: true,
    incomplete: false,
    proof: "valide" as const,
  })),
  plannedMin: 0,
  workedMin: 0,
  daysPresent: days,
  daysEmarged: 0,
  daysMissing: 0,
  daysIncomplete: 0,
  signature: { status: "a_signer", label: "Non signé", signedAt: null, png: null, detail: "" },
});
const pages = async (rows: PresencePdfInput["rows"], newPagePerEmployee: boolean) => {
  const bytes = await renderPresenceSheetPdf({
    establishment: "Le Bistrot Exemple",
    periodLabel: "décembre 2026",
    generatedAt: "26/12/2026",
    newPagePerEmployee,
    rows,
    kioskSignatures: new Map(),
  });
  return (await extractText(await getDocumentProxy(bytes), { mergePages: false })).text;
};

describe("feuille de présence du mois", () => {
  it("31 jours et la signature tiennent sur une page par salarié", async () => {
    const t = await pages([row("Camille EXEMPLE", 31), row("Alex DÉMO", 31)], true);
    expect(t).toHaveLength(2);
    expect(t[0]).toContain("Camille EXEMPLE");
    for (const p of t) expect(p).toContain("Signature du planning par le salarié");
  });

  it("une page de suite porte toujours le nom du salarié", async () => {
    for (const n of [29, 30, 31, 32, 45]) {
      const t = await pages([row("Camille EXEMPLE", n)], false);
      expect(t.length).toBeGreaterThan(1);
      for (const p of t.slice(1)) expect(p).toContain("Camille EXEMPLE (suite)");
    }
  });
});
