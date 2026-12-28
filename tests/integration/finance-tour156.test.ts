/** Audit 360°, chantier 19, tour 156 : remboursements, part d'un paiement, taux de TVA moyen et suites (C19-408 à C19-415). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
let T: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return { ...r.blocs[0]!, texte: plat(r.blocs[0]!.texte) };
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour156");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour156 SAS" })).id;
  const establishmentId = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  // Novembre : 274 € TTC encaissés, dont 165 € en carte écrite de deux façons, et 11 € rendus par avoir. TVA : 34 € sur 240 € HT.
  const r = await importSalesFile(T.ctx, {
    establishmentId,
    fileName: "novembre.csv",
    today: "2026-12-24",
    content: [
      "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement",
      "2026-11-10;T-1;Cuisine;110,00;10;;4;CB",
      "2026-11-11;T-2;Cuisine;55,00;10;;2;Carte bancaire",
      "2026-11-12;T-3;Vin;120,00;20;;4;Espèces",
      "2026-11-12;T-4;Cuisine;-11,00;10;;;Avoir client",
    ].join("\n"),
  });
  expect(r.ok).toBe(true);
  await createExpense(T.ctx, {
    establishmentId,
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    dataStatus: "real_unvalidated",
    category: "rent",
    label: "Loyer",
    amountHt: "60.00",
    vatRate: "0",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Questions d'argent (tour 156)", () => {
  it("les remboursements : leur montant et leur nombre (C19-408)", async () => {
    const b = await poser("Combien de remboursements en novembre ?");
    expect(b.titre).toBe("Remboursements en caisse");
    expect(b.texte).toContain("11,00 € TTC remboursés, sur 1 ligne négative");
    expect((await poser("Combien de remboursements en octobre ?")).texte).toBe(
      "Je n'ai aucune vente sur cette période.",
    );
  });
  it("la part d'un paiement écrit de deux façons, à côté d'un avoir (C19-409)", async () => {
    // 165 ÷ 274
    expect((await poser("Quelle part de mes ventes en carte en novembre ?")).texte).toBe(
      "165,00 € TTC en carte bancaire, soit 60,22 % des encaissements.",
    );
  });
  it("le taux de TVA moyen (C19-415)", async () => {
    // 34 ÷ 240
    expect((await poser("Quel est mon taux de TVA moyen en novembre ?")).texte).toContain(
      "Votre taux moyen est de 14,17 % des ventes HT. 34,00 €",
    );
    expect((await poser("Combien de TVA en novembre ?")).texte).not.toContain("taux moyen");
  });
  it("« et par jour ? » après un bénéfice reste sur le bénéfice (C19-411)", async () => {
    const b = await poser("Bénéfice de novembre", "et par jour ?");
    expect(b.titre).toBe("Résultat estimé");
    // (240 − 60) ÷ 30 jours
    expect(b.texte).toContain("6,00 € HT par jour, en moyenne sur 30 jours");
  });
  it("l'écart en pourcentage compare les deux périodes (C19-411)", async () => {
    const b = await poser("CA de novembre", "et octobre ?", "l'écart en pourcentage ?");
    expect(b.titre).toBe("Chiffre d'affaires");
  });
  it("le premier fournisseur, l'objectif : la réponse d'avant (C19-414)", async () => {
    expect((await poser("Budget de décembre", "on est dedans ?")).titre).toBe("Objectif du mois");
    expect((await poser("Qui sont mes 3 plus gros fournisseurs ?", "combien le premier ?")).titre).toBe("Achats");
    expect((await poser("Ventes à emporter en novembre", "quelle part du total ?")).titre).toContain("canal");
  });
  it("les jours dans le rouge et dans le vert (C19-411)", async () => {
    expect((await poser("Combien de jours dans le rouge en novembre ?")).titre).toBe("Jours en perte");
    expect((await poser("Combien de jours dans le vert en novembre ?")).titre).toBe("Jours avec un gain");
  });
});
