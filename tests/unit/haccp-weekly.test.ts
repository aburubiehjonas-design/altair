import { describe, expect, it } from "vitest";
import { haccpWeeklyText, weeklyLines } from "@/lib/haccp/weekly";
import type { DailyGrid } from "@/lib/services/haccp/haccp-daily";

const days = ["2026-12-07", "2026-12-08", "2026-12-09"].map((day, i) => ({ day, open: i !== 2, today: false }));
const grid: DailyGrid = {
  days,
  rows: [
    {
      module: "temperatures",
      label: "Relevés de température",
      href: "",
      cells: [
        { done: 4, expected: 4 },
        { done: 5, expected: 4 },
        { done: 0, expected: 4 },
      ],
    },
    {
      module: "nettoyage",
      label: "Nettoyage quotidien",
      href: "",
      cells: [
        { done: 3, expected: 5 },
        { done: 5, expected: 5 },
        { done: 0, expected: 5 },
      ],
    },
    {
      module: "tracabilite",
      label: "Étiquettes (traçabilité)",
      href: "",
      cells: [
        { done: 2, expected: null },
        { done: 1, expected: null },
        { done: 0, expected: null },
      ],
    },
    {
      module: "huiles",
      label: "Contrôles d'huile",
      href: "",
      cells: [
        { done: 0, expected: null },
        { done: 0, expected: null },
        { done: 0, expected: null },
      ],
    },
  ],
};

describe("Résumé HACCP du lundi (H-14)", () => {
  it("C01-108 : des livraisons contrôlées sans commande ne compensent pas des relevés oubliés", () => {
    const week = ["2026-12-07", "2026-12-08"].map((day) => ({ day, open: true, today: false }));
    const row = (module: "temperatures" | "receptions", label: string, cells: DailyGrid["rows"][0]["cells"]) => ({
      module,
      label,
      href: "",
      cells,
    });
    const w = weeklyLines({
      days: week,
      rows: [
        row("temperatures", "Relevés", [
          { done: 1, expected: 2 },
          { done: 0, expected: 2 },
        ]),
        row("receptions", "Réceptions", [
          { done: 3, expected: null },
          { done: 1, expected: 1 },
        ]),
      ],
    });
    expect(w.lines).toEqual([
      { label: "Relevés", done: 1, expected: 4 },
      { label: "Réceptions", done: 1, expected: 1 },
    ]);
    expect([w.done, w.expected]).toEqual([2, 5]);
  });

  it("compte les jours ouverts, plafonne le surplus, garde les jours incomplets", () => {
    const w = weeklyLines(grid);
    expect(w.lines).toEqual([
      { label: "Relevés de température", done: 8, expected: 8 },
      { label: "Nettoyage quotidien", done: 8, expected: 10 },
      { label: "Étiquettes (traçabilité)", done: 3, expected: null },
    ]);
    expect([w.done, w.expected, w.closedDays]).toEqual([16, 18, 1]);
    expect(w.missedDays).toEqual(["2026-12-07"]);
  });
  it("e-mail court : sujet avec le pourcentage, jours incomplets, lien", () => {
    const m = haccpWeeklyText(
      {
        organizationName: "Le Bistrot",
        week: { from: "2026-12-07", to: "2026-12-13" },
        establishments: [{ name: "Cuisine", grid }],
        link: "https://altair.paris/haccp/suivi",
      },
      "Léa",
    );
    expect(m.subject).toBe("HACCP : 88 % fait la semaine dernière");
    expect(m.text).toContain("Bonjour Léa,");
    expect(m.text).toContain("Cuisine : 88 % fait");
    expect(m.text).toContain("Nettoyage quotidien : 8/10");
    expect(m.text).toContain("Jours incomplets : lun. 7/12.");
    expect(m.text).toContain("https://altair.paris/haccp/suivi");
    // Tour 8 HACCP (v0.863) : « le point HACCP » (et non « l'HACCP »).
    expect(m.text).toContain("Voici le point HACCP de Le Bistrot du");
  });
});
