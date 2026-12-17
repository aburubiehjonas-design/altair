import { describe, expect, it } from "vitest";
import {
  detectPeriod,
  groupPages,
  matchPages,
  monthLabel,
  nameScore,
  normalizeText,
  pageHasNir,
  type SplitCandidate,
} from "@/lib/team/payslip-split";

// Personnes et numéros fictifs.
const C: SplitCandidate[] = [
  { id: "a", firstName: "Inès", lastName: "Exemple", birthName: "Exemple", nir: "2950375123456" },
  { id: "b", firstName: "Lou", lastName: "Fictif", birthName: "Fictif", nir: null },
  { id: "c", firstName: "Jean-Marc", lastName: "Durand", birthName: "Durand" },
  { id: "d", firstName: "Jean-Marc", lastName: "Durand", birthName: "Durand" },
];
const pad = "BULLETIN DE PAIE Période du 01/11/2026 au 30/11/2026 Salaire de base Heures ";

describe("normalisation et reconnaissance", () => {
  it("normalise accents et ponctuation", () => {
    expect(normalizeText("Léa-Marie O'Neil")).toBe("LEA MARIE O NEIL");
  });
  it("NIR imprimé avec espaces, 2A/2B conservés", () => {
    expect(pageHasNir("N° SS : 2 95 03 75 123 456 78", "295037512345678")).toBe(true);
    expect(pageHasNir("N° SS : 2 95 03 75 123 457 78", "295037512345678")).toBe(false);
    expect(pageHasNir("1 80 01 2A 004 012 34", "180012A004012")).toBe(true);
    expect(pageHasNir("rien", null)).toBe(false);
  });
  it("prénom et nom côte à côte ou séparés, nom de naissance accepté", () => {
    expect(nameScore("MME EXEMPLE INES SERVEUSE", C[0]!)).toBe(3);
    expect(nameScore("INES SERVEUSE EXEMPLE", C[0]!)).toBe(2);
    expect(nameScore("INESSA EXEMPLES", C[0]!)).toBe(0);
    expect(nameScore("DUPONT MARIE", { id: "x", firstName: "Marie", lastName: "Martin", birthName: "Dupont" })).toBe(3);
  });
});

describe("matchPages", () => {
  it("NIR, puis nom, suite de bulletin, homonymes, illisible", () => {
    const r = matchPages(
      [
        `${pad} Salarié : Mme Ines EXEMPLE N° SS 2 95 03 75 123 456 12`,
        `${pad} suite des cotisations net à payer`,
        `${pad} M. Lou FICTIF commis`,
        `${pad} M. Jean-Marc DURAND plongeur`,
        "",
        `${pad} Récapitulatif employeur des charges`,
      ],
      C,
    );
    expect(r.map((p) => [p.employeeId, p.reason])).toEqual([
      ["a", "nir"],
      ["a", "suite"],
      ["b", "nom"],
      [null, "homonymes"],
      [null, "illisible"],
      [null, "recap"],
    ]);
    expect(r[0]!.excerpt.length).toBeLessThanOrEqual(160);
  });
  it("une page qui nomme quelqu'un d'inconnu n'est pas une suite", () => {
    const r = matchPages(
      [`${pad} M. Lou FICTIF`, `${pad} Mme C. EXEMPL. serveuse`, `${pad} N SS 1 88 07 75 111 222 33`],
      C,
    );
    expect(r.slice(1).map((p) => [p.employeeId, p.reason])).toEqual([
      [null, "aucun"],
      [null, "aucun"],
    ]);
  });
  it("une page de récapitulatif après un bulletin n'est jamais rattachée au salarié", () => {
    const r = matchPages([`${pad} M. Lou FICTIF`, `${pad} Journal de paie total général`], C);
    expect(r[1]).toMatchObject({ employeeId: null, reason: "recap" });
  });
});

describe("mois de paie et regroupement", () => {
  it("lit la période", () => {
    expect(detectPeriod("Période du 01/11/2026 au 30/11/2026")).toBe("2026-11");
    expect(detectPeriod("Bulletin de salaire - Octobre 2026")).toBe("2026-10");
    expect(detectPeriod("Paie de 09/2026")).toBe("2026-09");
    expect(detectPeriod("aucune date")).toBeNull();
  });
  it("regroupe les pages par salarié dans l'ordre", () => {
    const g = groupPages([
      { page: 3, employeeId: "a" },
      { page: 1, employeeId: "a" },
      { page: 2, employeeId: null },
      { page: 4, employeeId: "b" },
    ]);
    expect([...g.entries()]).toEqual([
      ["a", [1, 3]],
      ["b", [4]],
    ]);
    expect(monthLabel("2026-02")).toBe("février 2026");
  });
});
