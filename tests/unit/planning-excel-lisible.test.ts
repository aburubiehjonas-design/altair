/**
 * Planning du mois en Excel : rien n'y est coupé (audit 360°, chantier 12, C12-219 et C12-220).
 * Une demi-journée travaillée puis absente (« 7h30 ½AM ») se lisait « h30 ½A », et Excel cachait la fin des règles de paie longues.
 */
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { MonthGridCell } from "@/lib/team/planning-month-grille";
import { renderMonthPlanningXlsx } from "@/lib/team/planning-month-xlsx";

const TRAVAIL: MonthGridCell = { text: "7h30", style: "work" };

function feuille(cells: MonthGridCell[], name = "Camille Fictif") {
  const zip = renderMonthPlanningXlsx({
    establishment: "Bistrot fictif",
    monthLabel: "décembre 2026",
    status: "Publié",
    generatedAt: "27/12/2026",
    totalHours: "20h",
    days: cells.map((_, i) => ({ day: i + 1, weekday: "L", weekend: false, holiday: null })),
    groups: [{ name: "Salle", rows: [{ name, contract: "35h", cells, hours: "20h", workedDays: 3 }] }],
  });
  const xml = strFromU8(unzipSync(zip)["xl/worksheets/sheet1.xml"]!);
  const largeurs = [...xml.matchAll(/<col min="\d+" max="\d+" width="([\d.]+)"/g)].map((m) => Number(m[1]));
  return { xml, largeurs };
}

describe("planning du mois en Excel : rien de coupé", () => {
  it("le jour d'une demi-journée s'élargit à son texte, les autres gardent leur largeur", () => {
    const { xml, largeurs } = feuille([TRAVAIL, { ...TRAVAIL, half: "maladie" }, TRAVAIL]);
    expect(xml).toContain("7h30 ½AM");
    expect(largeurs[3]).toBeGreaterThan("7h30 ½AM".length);
    expect([largeurs[2], largeurs[4]]).toEqual([5.6, 5.6]);
  });

  it("un nom long tient dans la première colonne", () => {
    const nom = "Marie-Christine de Montesquiou-Fictive";
    expect(feuille([TRAVAIL], nom).largeurs[0]).toBeGreaterThan(nom.length);
    expect(feuille([TRAVAIL]).largeurs[0]).toBe(26);
  });

  it("une règle de paie plus longue que sa ligne reçoit la hauteur qu'il lui faut", () => {
    const mois = Array.from({ length: 31 }, (_, i): MonthGridCell => (i ? TRAVAIL : { text: "AM", style: "maladie" }));
    const { xml } = feuille(mois);
    const ligne = (texte: string) => xml.split("<row ").find((r) => r.includes(texte))!;
    expect(Number(/ht="(\d+)"/.exec(ligne("Arrêt maladie : "))?.[1])).toBeGreaterThanOrEqual(30);
    expect(ligne("Repos hebdomadaire : ")).not.toContain("ht=");
  });
});
