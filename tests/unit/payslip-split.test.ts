import { describe, expect, it } from "vitest";
import {
  detectPeriod,
  groupPages,
  matchPages,
  monthLabel,
  nameScore,
  normalizeText,
  pageHasNir,
  pageNirs,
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
  it("C02-168 : le bulletin entier d'un inconnu n'est jamais proposé au collègue de la page d'avant", () => {
    const slip = (name: string) =>
      `BULLETIN DE PAIE ${name} Salaire de base 169,00 12,51 2114,19 Total cotisations 433,99 Net à payer 1680,20`;
    const of = (texts: string[]) => matchPages(texts, C).map((p) => [p.employeeId, p.reason]);
    const known = `${C[0]!.firstName} ${C[0]!.lastName}`;
    expect(of([slip(known), slip("INCONNU Paul")])[1]).toEqual([null, "aucun"]);
    // Une vraie deuxième page (titre répété, net à payer seulement à la fin) reste proposée comme suite.
    const first = `BULLETIN DE PAIE ${known} Salaire de base 169,00 12,51 2114,19 Total brut`;
    const second = "BULLETIN DE PAIE page 2 Total cotisations 433,99 Net à payer 1680,20";
    expect(of([first, second])[1]).toEqual([C[0]!.id, "suite"]);
    // Puis le bulletin entier d'un inconnu, comparé à toutes les pages du bulletin d'avant.
    expect(of([first, second, slip("INCONNU Paul")])[2]).toEqual([null, "aucun"]);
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

describe("un nom ne suffit pas toujours (C02-042)", () => {
  // Numéros fictifs dont la clé de contrôle est calculée.
  const cle = (core: string) => String(97n - (BigInt(core) % 97n)).padStart(2, "0");
  const imprime = (core: string) => `N SS ${core} ${cle(core)}`;
  const chef: SplitCandidate = { id: "chef", firstName: "Paul", lastName: "Martin", birthName: "Martin", nir: null };
  const inconnu1 = "1880775111222",
    inconnu2 = "2910669333444";
  const lire = (textes: string[], qui: SplitCandidate[]) =>
    matchPages(
      textes.map((t) => `${pad} ${t}`),
      qui,
    ).map((p) => [p.employeeId, p.reason]);

  it("lit les numéros imprimés et contrôle leur clé", () => {
    expect(pageNirs(imprime(inconnu1))).toEqual([{ core: inconnu1, sure: true }]);
    expect(pageNirs(`1 88 07 75 111 222 ${cle(inconnu1)}`)).toEqual([{ core: inconnu1, sure: true }]);
    expect(pageNirs("SIRET 123 456 789 00012, tél. 01 42 00 00 00")).toEqual([]);
    expect(pageNirs("1 88 07 2A 111 222")).toEqual([{ core: "188072A111222", sure: false }]);
  });

  it("le responsable qui signe ne reçoit pas le bulletin d'un salarié absent d'ALTAIR", () => {
    const signe = (core: string) => `Mme X ${imprime(core)} Le gérant Paul MARTIN`;
    // Son numéro est connu et ce n'est pas celui de la page.
    expect(lire([signe(inconnu1)], [{ ...chef, nir: "1700175999888" }])).toEqual([[null, "aucun"]]);
    // Son numéro n'est pas saisi : rien ne dit que ce soit le sien, donc à vérifier.
    expect(lire([signe(inconnu1)], [chef])).toEqual([["chef", "verifier"]]);
    expect(lire([signe(inconnu1), signe(inconnu2)], [chef])).toEqual([
      ["chef", "verifier"],
      ["chef", "verifier"],
    ]);
  });

  it("adresse, mots éparpillés ou état collectif : à vérifier", () => {
    expect(lire(["Mme Z demeurant 12 rue Paul Martin 75011 Paris"], [chef])).toEqual([["chef", "verifier"]]);
    expect(lire(["Paul Durant, 3 cité Martin"], [chef])).toEqual([["chef", "verifier"]]);
    expect(lire(["Journal de paie, établi par Paul Martin"], [chef])).toEqual([["chef", "verifier"]]);
    // Son vrai bulletin, même s'il habite une rue à son nom.
    expect(lire([`M. Paul MARTIN, 12 rue Paul Martin`], [chef])).toEqual([["chef", "nom"]]);
  });

  it("une page avec les numéros de plusieurs personnes n'est donnée à aucune", () => {
    const a = { ...chef, nir: inconnu1 },
      b: SplitCandidate = { id: "b2", firstName: "Lou", lastName: "Fictif", birthName: "Fictif", nir: inconnu2 };
    const liste = `${imprime(inconnu1)} 1 500,00 ${imprime(inconnu2)} 1 600,00`;
    expect(lire([liste], [a, b])).toEqual([[null, "recap"]]);
    expect(lire([liste], [a])).toEqual([[null, "recap"]]);
  });
});
