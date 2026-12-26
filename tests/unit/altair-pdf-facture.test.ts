import { describe, expect, it } from "vitest";
import { toDecimal } from "@/lib/finance/decimal";
import { checkFinancialText, explainGap, financeTries } from "@/lib/pdf-engine/finance-check";

const check = (lines: string) => {
  const r = checkFinancialText(`Facture 77\n03/11/2026\n${lines}`);
  return { verdict: r.verdict, totals: r.totals, says: r.findings.map((f) => f.message).join(" | ") };
};
const END = "Total HT 100,00\nTVA 20 % 20,00\nTotal TTC 120,00";

describe("Vérifier une facture : remises, frais, consignes et acomptes ne sont pas des erreurs", () => {
  it("remise en pied, en montant ou en pourcentage", () => {
    const foot = "TVA 20 % 16,20\nTotal TTC 97,20";
    const amount = check(`Vin 10 9,00 90,00\nRemise 10 % -9,00\nTotal HT 81,00\n${foot}`);
    expect(amount.verdict).toBe("ok");
    expect(amount.says).toContain("Somme des lignes et « Remise 10 % -9,00 » = total HT");
    expect(check(`Vin 10 9,00 90,00\nRemise 10 %\nNet HT 81,00\n${foot}`).verdict).toBe("ok");
  });

  it("frais de port compris dans le total HT", () => {
    expect(check(`Carton 4 22,00 88,00\nFrais de port 12,00\n${END}`).verdict).toBe("ok");
  });

  it("consigne hors total HT, ajoutée au net à payer", () => {
    const r = check(`Fût 2 50,00 100,00\nConsigne 2 30,00 60,00\n${END}\nConsignes 60,00\nNet à payer 180,00`);
    expect(r.verdict).toBe("ok");
    expect(r.totals.ttc).toBe("120.00");
  });

  it("acompte : le total TTC reste le TTC, le net à payer est expliqué", () => {
    const r = check(`Buffet 1 100,00 100,00\n${END}\nAcompte versé 40,00\nNet à payer 80,00`);
    expect(r).toMatchObject({ verdict: "ok", totals: { ttc: "120.00" } });
    expect(r.says).toContain("Acompte versé 40,00");
  });

  it("net à payer sans explication : à vérifier ; vraie erreur de total : toujours signalée", () => {
    expect(check(`Vin 10 10,00 100,00\n${END}\nNet à payer 150,00`).verdict).toBe("a_verifier");
    expect(check(`Vin 10 10,00 100,00\nRemise -5,00\n${END.replace("120,00", "122,00")}`).verdict).toBe("incoherent");
    expect(check(`Vin 10 9,00 90,00\nFrais de port 3,00\n${END}`).verdict).toBe("incoherent");
  });

  it("avoir : montants négatifs gardés", () => {
    const r = check("Retour riz -2 28,50 -57,00\nTotal HT -57,00\nTVA 5,5 % -3,14\nTotal TTC -60,14");
    expect(r).toMatchObject({ verdict: "ok", totals: { ht: "-57.00", ttc: "-60.14" } });
  });

  it("milliers à l'anglaise, et facture sans TVA", () => {
    const uk = check("Table 1 1,100.00 1,100.00\nTotal HT 1,100.00\nTVA 20 % 220.00\nTotal TTC 1,320.00");
    expect(uk).toMatchObject({ verdict: "ok", totals: { ht: "1100.00", ttc: "1320.00" } });
    const none = check("Total HT 500,00\nTVA non applicable, art. 293 B du CGI\nTotal à payer 500,00");
    expect(none.says).toContain("Sans TVA : HT = TTC");
  });

  it("totaux en colonnes sous leurs noms : lus, et une erreur y est vue", () => {
    const stacked = (ttc: string) =>
      check(`Huile 4 25,00 100,00\nTotal HT      TVA       Total TTC\n100,00 €      20,00 €   ${ttc} €`);
    expect(stacked("120,00")).toMatchObject({ verdict: "ok", totals: { ht: "100.00", tva: "20.00", ttc: "120.00" } });
    expect(stacked("125,00").verdict).toBe("incoherent");
  });

  it("tableau de TVA : chaque taux contrôlé, sans compter deux fois une TVA déjà écrite", () => {
    const table = (vat: string) =>
      check(`Huile 4 25,00 100,00\nTaux TVA   Base HT   Montant\n5,50 %   60,00   3,30\n20,00 %   40,00   ${vat}\n`);
    expect(table("8,00").totals.vatByRate).toHaveLength(2);
    expect(table("9,00").verdict).toBe("incoherent");
    const twice = check(`Huile 4 25,00 100,00\nTVA 20 % 20,00\nTaux TVA   Base   Montant\n20 %  100,00  20,00\n${END}`);
    expect(twice).toMatchObject({ verdict: "ok", totals: { tva: "20.00" } });
  });

  it("taux ou code de TVA après le montant ; lignes écrites TTC", () => {
    expect(check(`Tomate cat 1 6,000 KG 2,35 14,10 5,5\nTotal HT 14,10\nTVA 5,5 % 0,78\nTotal TTC 14,88`).verdict).toBe(
      "ok",
    );
    const menu = check("Menu 2 24,00 48,00\nCafé 2 3,00 6,00\nTotal TTC 54,00\nDont TVA 10 % 4,91\nTotal HT 49,09");
    expect(menu.verdict).toBe("ok");
    expect(menu.says).toContain("prix écrits TTC");
  });

  it("ticket de caisse sans total HT : la TVA est contrôlée dans le TTC", () => {
    const till = (vat: string) => check(`Pain 3 1,40 4,20\nTotal TTC 4,20\nDont TVA 5,5 % ${vat}`);
    expect(till("0,22").verdict).toBe("ok");
    expect(till("0,22").says).toContain("TVA 5,5 % comprise dans le TTC");
    expect(till("0,84").verdict).toBe("a_verifier");
  });

  it("acompte écrit mais non déduit du net à payer : à vérifier", () => {
    const bill = (net: string) =>
      check(
        `Huile 4 50,00 200,00\nTotal HT 200,00\nTVA 20 % 40,00\nTotal TTC 240,00\nAcompte versé 42,00\nNet à payer ${net}`,
      );
    expect(bill("240,00").verdict).toBe("a_verifier");
    expect(bill("240,00").says).toContain("non déduit");
    expect(bill("198,00").verdict).toBe("ok");
  });

  it("noms des totaux puis montants, l'un sous l'autre : lus ; sinon, dits non lus", () => {
    const bill = (amounts: string) => check(`Huile 4 25,00 100,00\nTotal HT\nTotal TVA\nTotal TTC\n${amounts}`);
    expect(bill("100,00 €\n20,00 €\n120,00 €")).toMatchObject({
      verdict: "ok",
      totals: { ht: "100.00", ttc: "120.00" },
    });
    expect(bill("100,00 €\n20,00 €\n125,00 €").verdict).toBe("incoherent");
    const lost = bill("Merci de votre visite");
    expect(lost.verdict).toBe("a_verifier");
    expect(lost.says).toContain("Total HT et TTC");
  });

  it("aucun calcul possible : jamais annoncé comme juste", () => {
    expect(check("Bonjour, voici le document").verdict).toBe("a_verifier");
  });

  it("explication la plus simple, et aucune si rien ne tombe juste", () => {
    const x = (v: string, line: number) => ({ value: toDecimal(v), line });
    const list = [x("5", 1), x("7", 2), x("12", 3)];
    expect(explainGap(toDecimal("12"), list)!.map((e) => e.line)).toEqual([3]);
    expect(explainGap(toDecimal("3"), list)).toBeNull();
  });
});

describe("ticket de restaurant", () => {
  const ticket = (tva: string) =>
    [
      "24/12/2026 13:42  Table 7",
      "2 x Menu midi   18,90   37,80",
      "1 x Verre vin    6,50    6,50",
      "2 x Café         2,20    4,40",
      "TOTAL TTC               48,70",
      `dont TVA 10 %  42,20     ${tva}`,
      "dont TVA 20 %   6,50     1,08",
    ].join("\n");

  it("l'heure et la table ne sont pas un article, la TVA se calcule sur des montants TTC", () => {
    const r = checkFinancialText(ticket("3,84"));
    expect(r.verdict).toBe("ok");
    expect(r.lines).toHaveLength(3);
    expect(r.findings.map((f) => f.message)).toContain("TVA 10 % = base × taux (base TTC)");
  });

  it("une TVA fausse reste signalée", () => expect(checkFinancialText(ticket("4,84")).verdict).toBe("incoherent"));
});

it("virgule perdue au scan : la bonne lecture est proposée, rien n'est corrigé", () => {
  const r = checkFinancialText("Tomates   10   235   23,50 €\nFarine   10   240   23,50 €");
  expect(r.findings.map((f) => [f.status, f.suggestion])).toEqual([
    ["a_verifier", "Tomates 10 2,35 23,50 €"],
    ["a_verifier", undefined],
  ]);
  expect(r.lines).toHaveLength(0);
});

describe("C19-195 : une TVA mal lue ne laisse plus passer un total faux", () => {
  const wine = (foot: string) => check(`Vin 2 50,00 100,00\nTotal HT 100,00\n${foot}`);
  it("montant de TVA égal au taux (100 € HT à 20 %)", () => {
    expect(wine("TVA 20,00 % 20,00\nTotal TTC 120,00")).toMatchObject({ verdict: "ok", totals: { tva: "20.00" } });
    expect(wine("TVA 20,00 % 20,00\nTotal TTC 125,00").verdict).toBe("incoherent");
    expect(wine("TVA (5,50 %) 5,50\nTotal TTC 105,50").totals.tva).toBe("5.50");
  });
  it("TVA écrite sans son taux", () => {
    for (const line of ["TVA 20,00", "Montant TVA : 20,00 €", "Montant de la TVA 20,00 EUR"]) {
      expect(wine(`${line}\nTotal TTC 120,00`)).toMatchObject({ verdict: "ok", totals: { tva: "20.00" } });
      expect(wine(`${line}\nTotal TTC 130,00`).verdict).toBe("incoherent");
    }
    expect(wine("N° TVA FR 12 345 678 901\nTVA 20 % 20,00\nTotal TTC 120,00").verdict).toBe("ok");
  });
  it("TVA introuvable : à vérifier, jamais « tout est juste »", () => {
    const r = wine("Total TTC 125,00");
    expect(r.verdict).toBe("a_verifier");
    expect(r.says).toContain("Montant de TVA non lu : le passage de 100,00 HT à 125,00 TTC");
    expect(wine("Prix nets, TVA comprise 12,00\nTotal TTC 120,00").verdict).toBe("a_verifier");
  });
});

describe("facture démesurée (C13-170)", () => {
  // Des nombres tous différents : aucune combinaison ne tombe juste, elles sont donc toutes essayées.
  const numbers = (n: number) => Array.from({ length: n }, (_, i) => String(1237 + i * 97)).join(" ");
  const loaded = `Remise produit 7,3 % ${numbers(38)} 20\n`;
  it("des lignes chargées de nombres : refusée avec un message, jamais vérifiée à moitié", () => {
    expect(() => checkFinancialText(loaded.repeat(60))).toThrow(/trop de nombres pour une facture/);
  });
  it("les deux lectures d'un même document se partagent les essais", () => {
    const left = financeTries();
    const before = left.tries;
    checkFinancialText(loaded, left);
    expect(left.tries).toBeLessThan(before);
    left.tries = 10;
    expect(() => checkFinancialText(loaded, left)).toThrow(/trop de nombres/);
  });
  it("une longue facture ordinaire passe, même quand toutes ses lignes sont fausses", () => {
    const r = checkFinancialText("Tomates grappe 12 2,35 5,50 31,00\n".repeat(3_000));
    expect(r.findings.filter((f) => f.kind === "ligne")).toHaveLength(3_000);
  });
});
