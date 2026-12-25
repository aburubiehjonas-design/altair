import { describe, expect, it } from "vitest";
import { comparePayslip, expectedFrom, fmtCheck, numbersOf, readPayslip } from "@/lib/team/payslip-check";

// Bulletin fictif (mise en page d'un logiciel de paie : libellé, base, taux, montant). Aucune donnée réelle.
const BULLETIN = `BULLETIN DE PAIE Période du 01/11/2026 au 30/11/2026
Salarié : Lina Fictif Serveur Niveau I Échelon 1
Salaire de base 151,67 12,1300 1 839,76
Heures supplémentaires 10 % 17,33 13,3430 231,23
Heures supplémentaires 20 % 4,00 14,5560 58,22
Heures complémentaires 10 % 2,50 13,3430 33,36
Avantage en nature nourriture du 01/11 au 30/11 22 4,39 96,58
Indemnité compensatrice de nourriture 3 4,39 13,17
Prime exceptionnelle 120,00
Prime d'ancienneté 35,00
SALAIRE BRUT 2 427,32
Versement mobilité 2 427,32 2,95 % 71,61
Remboursement Navigo 50 % 90,80 45,40
Acompte du 15/11/2026 -300,00
NET À PAYER 1 512,40`;

const SENT = {
  heures: "151,67",
  contratMaj: "17,33",
  sup10: "",
  sup20: "4,00",
  sup50: "",
  comp10: "2,50",
  comp25: "",
  repas: "22",
  acompte: "300,00 €",
  primes: "120,00 € (Prime exceptionnelle)",
  transport: "Navigo mois 45,40 €",
};

describe("contrôle des bulletins", () => {
  it("nombres au format français, négatifs et milliers", () => {
    expect(numbersOf("Brut 2 427,32 et -300,00 puis 4.39").map((d) => d.toFixed(2))).toEqual([
      "2427.32",
      "-300.00",
      "4.39",
    ]);
  });

  it("lit les points du bulletin sans les faux amis", () => {
    const r = readPayslip(BULLETIN);
    expect(r.readable).toBe(true);
    expect(r.found.repas?.total).toBe("22.00");
    // Le versement mobilité (taxe de l'employeur) n'est pas un remboursement de transport.
    expect(r.found.transport?.total).toBe("45.40");
    expect(r.found.acompte?.total).toBe("300.00");
    // La prime d'ancienneté du cabinet n'est pas une variable envoyée.
    expect(r.found.primes?.total).toBe("120.00");
    expect(r.found.heuresSup?.total).toBe("21.33");
    expect(r.found.heuresComp?.total).toBe("2.50");
  });

  it("reprise des repas en bas de bulletin et lignes d'exonération : pas des quantités (C02-124)", () => {
    // Libellés d'un modèle de bulletin HCR publié par L'Hôtellerie Restauration et de l'arrêté du 31/01/2023 ; montants fictifs.
    const suite = [
      "Réductions salariales sur heures supplémentaires 58,22 11,31 6,58",
      "Montant net des heures compl/suppl. exonérées 289,45",
      "Montant net des HC/HS/RTT exonérées 289,45",
      "Cumul heures supplémentaires 120,00",
    ];
    for (const reprise of [
      "Avantages nourriture - 96,58",
      "Avantages nourriture 96,58",
      "Avantages nourriture 96,00",
    ]) {
      const r = readPayslip([BULLETIN, reprise, ...suite].join("\n"));
      expect(r.found.repas?.total, reprise).toBe("22.00");
      expect(r.found.heuresSup?.total).toBe("21.33");
      expect(r.found.heuresComp?.total).toBe("2.50");
      expect(comparePayslip(r, SENT).verdict).toBe("conforme");
    }
    // Deux lignes de repas avec leur quantité restent additionnées.
    const deux = BULLETIN.replace(
      "nourriture du 01/11 au 30/11 22 4,39 96,58",
      "nourriture midi 12 4,39 52,68\nAvantage repas soir 10 4,39 43,90",
    );
    expect(readPayslip(deux).found.repas?.total).toBe("22.00");
  });

  it("valeurs attendues d'après la ligne envoyée", () => {
    expect(expectedFrom(SENT)).toEqual({
      repas: "22.00",
      acompte: "300.00",
      primes: "120.00",
      transport: "45.40",
      heuresSup: "21.33",
      heuresComp: "2.50",
    });
    expect(
      expectedFrom({
        transport:
          "Navigo mois 45,40 € + Vélo en libre-service 18,60 € = 64,00 € · temps partiel < mi-temps : 40 % de la prise en charge (R3261-9) · Prime transport 20 €",
      }).transport,
    ).toBe("84.00");
  });

  it("bulletin conforme", () => {
    const c = comparePayslip(readPayslip(BULLETIN), SENT);
    expect(c.verdict).toBe("conforme");
    expect(c.items.every((i) => i.status === "ok")).toBe(true);
  });

  it("écart, point absent du bulletin, point en plus", () => {
    const c = comparePayslip(readPayslip(BULLETIN.replace("nourriture du 01/11 au 30/11 22", "nourriture 20")), {
      ...SENT,
      acompte: "",
      primes: "150,00 € (Prime)",
      sup50: "1,50",
    });
    expect(c.verdict).toBe("a_verifier");
    const by = Object.fromEntries(c.items.map((i) => [i.key, i.status]));
    expect(by).toMatchObject({
      repas: "ecart",
      primes: "ecart",
      heuresSup: "ecart",
      acompte: "en_plus",
      transport: "ok",
    });
    const missing = comparePayslip(readPayslip(BULLETIN.replace(/Remboursement Navigo.*\n/, "")), SENT);
    expect(missing.items.find((i) => i.key === "transport")!.status).toBe("absent");
  });

  it("bulletin scanné : illisible, rien n'est deviné", () => {
    expect(comparePayslip(readPayslip("   \n "), SENT)).toEqual({ verdict: "illisible", items: [] });
  });

  it("affichage", () => {
    expect(fmtCheck("22.00", "nombre")).toBe("22");
    expect(fmtCheck("45.40", "euros")).toBe("45,40 €");
    expect(fmtCheck("21.33", "heures")).toBe("21,33 h");
    expect(fmtCheck(null, "euros")).toBe("—");
  });
});
