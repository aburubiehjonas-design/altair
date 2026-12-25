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

  describe("présentations de lignes relevées par le contre-audit du 25/12 (CA02-16)", () => {
    const read = (...l: string[]) => {
      const found = readPayslip(
        ["BULLETIN DE PAIE Période du 01/11/2026 au 30/11/2026", "x".repeat(80), ...l].join("\n"),
      ).found;
      return Object.fromEntries(Object.entries(found).map(([key, v]) => [key, v!.total]));
    };
    it.each([
      "Avantage nature repas 22 4,39 96,58",
      "Avantage en nature - Repas 22 4,39 96,58",
      "Avantage en nature : nourriture 22,00 4,39 96,58",
      "Avantages en nature (repas) 22 4,39 96,58",
      "Av. nat. nourriture 22 4,39 96,58",
      "A.N. repas 22 4,39 96,58",
      "Nourriture HCR 22 4,39 96,58",
      "Repas pris 22",
      // Relevé par le contre-audit du 25/12 : prix avant le nombre, montant en premier, « Nb repas ».
      "Avantage nourriture 4,39 22,00 96,58",
      "Avantage nourriture 96,58 22 4,39",
      "Nb repas nourris 22 4,39 96,58",
      "Nombre de repas 22",
    ])("repas : %s", (l) => {
      expect(read(l)).toEqual({ repas: "22.00" });
      for (const reprise of [
        "Déduction avantage repas 22,00 4,39 96,58",
        "Reprise avantage nourriture 22,00 4,39 96,58",
        "Retenue nourriture 96,58",
        "Avantage nourriture 96,58-",
        "Avantage nourriture 22 4,39 96,58-",
        "Cumul avantage nourriture 250 1097,50",
        l,
      ])
        expect(read(l, reprise), reprise).toEqual({ repas: "22.00" });
    });
    it.each([
      "HS 110 17,33 13,3430 231,23",
      "HS 110 17,33",
      "H.S. 110 % 17,33 13,3430 231,23",
      "Heures sup. de 36 à 39h 17,33 13,3430 231,23",
      "Heures sup (36e à 39e heure) 17,33 13,3430 231,23",
      "Heures supplémentaires de la 36ème à la 39ème heure 17,33",
      "Heures majorées 110 % 17,33 13,3430 231,23",
      "Heures supplémentaires 17h20 13,3430 231,23",
      "Heures supplémentaires 17 h 20",
      "HS 110 17h20",
      "Heures supplémentaires 17:20 13,3430 231,23",
    ])("heures supplémentaires : %s", (l) => {
      expect(read(l)).toEqual({ heuresSup: "17.33" });
      for (const autre of [
        "Majoration heures sup 10 % 17,33 1,2130 21,02",
        "Heures sup défiscalisées 231,23",
        "Dont heures supplémentaires 231,23",
        "Repos compensateur HS acquis 4,00",
        "Heures supplémentaires 231,23",
      ])
        expect(read(l, autre), autre).toEqual({ heuresSup: "17.33" });
    });
    it("au-delà d'un rang, deux tranches additionnées", () => {
      expect(read("Heures sup au-delà de 43h 2,00 18,1950 36,39", "HS 120 4,00 14,5560 58,22")).toEqual({
        heuresSup: "6.00",
      });
    });
    it("heures complémentaires, acompte, transport et primes", () => {
      expect(read("Heures complémentaires 110 2,50", "Mutuelle HC 2,50")).toEqual({ heuresComp: "2.50" });
      expect(read("Acompte 1.200,00", "Net à payer avant acompte 1 812,40", "Total acomptes 1.200,00")).toEqual({
        acompte: "1200.00",
      });
      expect(read("Avance sur salaire 300,00-")).toEqual({ acompte: "300.00" });
      expect(
        read(
          "Remboursement transport 45,40",
          "Total indemnités non soumises transport 45,40",
          "Mobilité régionale transport 2 427,32 0,15 3,64",
        ),
      ).toEqual({ transport: "45.40" });
      expect(read("Prime exceptionnelle 120,00", "Total primes 120,00")).toEqual({ primes: "120.00" });
    });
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

  it("taux horaire écrit avant les heures (CA02-17)", () => {
    const lu = (ligne: string) => readPayslip(`${BULLETIN.replace(/^.*[Hh]eures.*$/gm, "")}\n${ligne}`).found;
    expect(lu("Heures supplémentaires 10 % 13,3430 17,33 231,23").heuresSup?.total).toBe("17.33");
    expect(lu("Heures supplémentaires 10 % 17,33 13,3430 231,23").heuresSup?.total).toBe("17.33");
    expect(lu("Heures supplémentaires 10 % 17,3300 13,3430 231,23").heuresSup?.total).toBe("17.33");
    expect(lu("Heures complémentaires 10 % 13,3430 4,50 60,04").heuresComp?.total).toBe("4.50");
  });

  it("taux puis nombre et montant collés par l'espace des milliers (CA02-18)", () => {
    const lu = (ligne: string) =>
      readPayslip(`${BULLETIN.replace(/^.*([Hh]eures|[Rr]epas|nourriture).*$/gm, "")}\n${ligne}`).found;
    expect(lu("Heures supplémentaires 25 % 15,63750 12 187,65").heuresSup?.total).toBe("12.00");
    expect(lu("Heures supplémentaires 25 % 15,6375 12 187,65").heuresSup?.total).toBe("12.00");
    expect(lu("Heures supplémentaires 25 % 15,63750 12,00 187,65").heuresSup?.total).toBe("12.00");
    expect(lu("Avantages repas 4,22 45 189,90").repas?.total).toBe("45.00");
    // Un vrai montant de plus de mille euros reste entier.
    expect(lu("Heures supplémentaires 25 % 80,00 15,6375 1 251,00").heuresSup?.total).toBe("80.00");
    // Taux et montant sans les heures : non reconnu, jamais 15,64 heures.
    expect(lu("Heures supplémentaires 25 % 15,63750 187,65").heuresSup).toBeUndefined();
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
