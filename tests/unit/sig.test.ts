import { describe, expect, it } from "vitest";
import { computeSig, parseTrialBalanceLine, type TrialBalanceLine } from "@/lib/finance";

const L = (number: string, debits: string, credits = "0.00"): TrialBalanceLine => ({
  number,
  label: number,
  debits,
  credits,
});

describe("SIG depuis la balance Pennylane", () => {
  it("restaurant : marge commerciale, valeur ajoutée, EBE, résultat courant et net ; comptes de bilan ignorés", () => {
    const s = computeSig([
      L("601000", "18450.00"),
      L("607000", "4120.00"),
      L("613200", "6200.00"),
      L("606100", "1830.00"),
      L("622600", "900.00"),
      L("635110", "410.00"),
      L("641000", "15800.00"),
      L("645100", "4950.00"),
      L("661160", "320.00"),
      L("706000", "0.00", "52300.00"),
      L("707000", "0.00", "13100.00"),
      L("512000", "61200.00", "48700.00"),
    ]);
    expect(s).toMatchObject({
      chiffreAffaires: "65400.00",
      margeCommerciale: "8980.00",
      production: "52300.00",
      consommations: "27380.00",
      valeurAjoutee: "33900.00",
      ebe: "12740.00",
      resultatExploitation: "12740.00",
      resultatFinancier: "-320.00",
      rcai: "12420.00",
      resultatNet: "12420.00",
      matieres: "22570.00",
      personnel: "20750.00",
      accounts: 12,
    });
  });

  it("dotations, reprises, avoirs, exceptionnel et impôt aux bons étages ; variation de stock signée", () => {
    const s = computeSig([
      L("706000", "200.00", "10200.00"),
      L("601000", "3000.00", "100.00"),
      L("603100", "0.00", "400.00"),
      L("681120", "500.00"),
      L("781500", "0.00", "50.00"),
      L("671000", "80.00"),
      L("695000", "1000.00"),
    ]);
    expect(s.chiffreAffaires).toBe("10000.00");
    expect(s.matieres).toBe("2500.00"); // 3000 − 100 d'avoir − 400 de stock en hausse
    expect(s.ebe).toBe("7500.00");
    expect(s.resultatExploitation).toBe("7050.00");
    expect([s.resultatExceptionnel, s.impot, s.resultatNet]).toEqual(["-80.00", "1000.00", "5970.00"]);
  });

  it("lecture tolérante d'une ligne", () => {
    expect(
      parseTrialBalanceLine({ formatted_number: "641000", label: "Salaires", debits: "10.5", credits: 0 }),
    ).toEqual({ number: "641000", label: "Salaires", debits: "10.5", credits: "0" });
    expect(parseTrialBalanceLine({ number: "", debits: "1" })).toBeNull();
    // FIN-20 : un montant illisible écarte la ligne (jamais lu comme 0).
    expect(parseTrialBalanceLine({ number: "641000", debits: "abc" })).toBeNull();
    expect(parseTrialBalanceLine({ number: "641000", debits: "12" })!.credits).toBe("0");
  });
});
