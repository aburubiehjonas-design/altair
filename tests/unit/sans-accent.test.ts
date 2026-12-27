import { describe, expect, it } from "vitest";
import { chiffresTelephone, motsCherches, sansAccent, trouve, trouveMots } from "@/lib/format/sans-accent";
import { closestWord, gluedName } from "@/lib/search/suggest";
import { retourTardif } from "@/lib/home/fresh";
import { montantCherche } from "@/lib/search/numbers";

describe("recherche sans accent", () => {
  it("accents, majuscules, ligatures et apostrophes ignorés", () => {
    expect(sansAccent("Crème BRÛLÉE à l’Œuf")).toBe("creme brulee a l'oeuf");
    expect(trouve("Épicerie fine", " epicerie ")).toBe(true);
    expect(trouve("Bœuf haché", "boeuf hache")).toBe(true);
    expect(trouve("Creme", "crème")).toBe(true);
    expect(trouve(null, "x")).toBe(false);
  });
});

describe("recherche comme on tape (audit 360°, chantier 08, tour 6)", () => {
  it("pluriel et trait d'union ignorés, numéros laissés entiers", () => {
    expect(trouveMots("Tomate cerise", "tomates cerises")).toBe(true);
    expect(trouveMots("Tomates pelées", "tomate")).toBe(true);
    expect(trouveMots("Gâteau", "gâteaux")).toBe(true);
    expect(trouveMots("Jean Pierre", "jean-pierre")).toBe(true);
    expect(motsCherches("BC-2026-0012 noix riz")).toEqual(["BC-2026-0012", "noix", "riz"]);
  });

  it("un téléphone se tape de toutes les façons", () => {
    for (const v of ["06 12 34", "+33 6 12 34", "+33 (0)6 12 34", "0033 6.12.34"])
      expect(chiffresTelephone(v)).toBe("61234");
    expect(chiffresTelephone("lot 12")).toBe("");
  });

  it("un montant demande ses centimes", () => {
    expect(
      ["1 593,95", "1593.95 €", "185,26", "185 €", "1 200€", "185,26€ ttc", "185 euros", "154,38 HT"].map(
        montantCherche,
      ),
    ).toEqual(["1593.95", "1593.95", "185.26", "185.00", "1200.00", "185.26", "185.00", "154.38"]);
    expect(["185", "23/12", "lot 1,20", "1,234"].map(montantCherche)).toEqual([null, null, null, null]);
  });

  it("Mon espace relit son planning après deux minutes hors de l'appli, pas avant", () => {
    expect([retourTardif(0, 119_999, 120_000), retourTardif(0, 120_000, 120_000)]).toEqual([false, true]);
  });

  it("faute de frappe : le mot connu le plus proche, jamais un mot éloigné", () => {
    const known = ["saumon", "beurre", "mozzarella", "crème", "lefèvre"];
    expect(["saumn", "saumno", "buerre", "mozarela", "creem", "lefevbre"].map((w) => closestWord(w, known))).toEqual([
      "saumon",
      "saumon",
      "beurre",
      "mozzarella",
      "crème",
      "lefèvre",
    ]);
    // À côté d'une page qui ressemble : une seule faute, jamais sur la première lettre (C08-182).
    expect(closestWord("rousel", ["Roussel"], true)).toBe("Roussel");
    expect(closestWord("housel", ["Roussel"], true)).toBeNull();
    expect(closestWord("planing", ["Planchas"], true)).toBeNull();
    expect(["saum", "thon", "xyzabc", "sel"].map((w) => closestWord(w, known))).toEqual([null, null, null, null]);
  });
});

describe("nom écrit collé ou séparé (C08-244)", () => {
  const names = [
    "Marco D'Angelo",
    "Coca-Cola Services",
    "Saint-Honoré Viandes",
    "7 Up 33cl",
    "A.B.C. Boissons",
    "Crème 35 %",
  ];
  it.each([
    ["dangelo", "D'Angelo"],
    ["cocacola", "Coca-Cola"],
    ["st honoré", "Saint-Honoré"],
    ["st. honore", "Saint-Honoré"],
    ["7up", "7 Up"],
    ["abc boissons", "A.B.C. Boissons"],
    ["creme 35%", "Crème 35"],
  ])("« %s » → « %s »", (typed, said) => expect(gluedName(typed, names)).toBe(said));
  it("rien pour un morceau, un numéro ou un nom trop court", () =>
    expect(["cocacol", "35", "up", "angelos", "steak"].map((q) => gluedName(q, names))).toEqual(Array(5).fill(null)));
});
