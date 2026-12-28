/** Audit 360°, chantier 19, tours 174 à 178 : « par couvert », « compare les deux », midi face au soir, jours fériés, croissance et marge de sécurité (C19-455 à C19-468). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { type Reponse } from "@/lib/ialtair/reponse";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Chaque jour du 1er octobre au 23 décembre : le midi, 10 couverts et 110 € TTC (100 € HT) ; le soir,
// 5 couverts et 220 € TTC (200 € HT). Les 1er et 11 novembre, fériés, le soir compte 15 couverts. Charges d'octobre : loyer 930 €,
// marchandises 2 790 €. De novembre : loyer 900 €, marchandises 2 700 €. De décembre : loyer 930 €, marchandises 2 790 €.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let T: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (...questions: string[]) => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(T.ctx, q, vue, r?.contexte ?? null, new Date("2026-12-28T11:00:00Z"));
  const b = r!.blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " "), blocs: r!.blocs.length };
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour174");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour174 SAS" })).id;
  const establishmentId = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  const lignes: string[] = [];
  for (let t = Date.UTC(2026, 9, 1); t <= Date.UTC(2026, 11, 23); t += 86_400_000) {
    const jour = new Date(t).toISOString().slice(0, 10);
    const soir = jour === "2026-11-01" || jour === "2026-11-11" ? 15 : 5;
    lignes.push(
      `article;${jour};M-${jour};1;Midi;Cuisine;110,00;10;100,00;10;CB`,
      `article;${jour};S-${jour};1;Soir;Cuisine;220,00;10;200,00;${soir};CB`,
    );
  }
  const r = await importSalesFile(T.ctx, {
    establishmentId,
    fileName: "ventes.csv",
    today: "2026-12-28",
    content: [
      "type_ligne;date;reference;ligne;service;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement",
      ...lignes,
    ].join("\n"),
  });
  expect(r.ok).toBe(true);
  for (const [mois, dernier, loyer, marchandises] of [
    ["2026-10", 31, "930.00", "2790.00"],
    ["2026-11", 30, "900.00", "2700.00"],
    ["2026-12", 31, "930.00", "2790.00"],
  ] as const)
    for (const [category, label, montant] of [
      ["rent", "Loyer", loyer],
      ["food", "Marchandises", marchandises],
    ] as const)
      await createExpense(T.ctx, {
        establishmentId,
        periodStart: `${mois}-01`,
        periodEnd: `${mois}-${dernier}`,
        dataStatus: "real_unvalidated",
        category,
        label,
        amountHt: montant,
        vatRate: "0",
      });
}, 60_000);
afterAll(async () => {
  await pool.end();
});

describe("Le midi face au soir (C19-455)", () => {
  it.each(["Combien rapporte le midi par rapport au soir en octobre", "CA du midi comparé au soir en octobre"])(
    "%s",
    async (q) => {
      const b = await poser(q);
      expect(b.titre).toBe("Ventes par service");
      // 31 jours : 3 100 € le midi, 6 200 € le soir.
      expect(b.texte).toContain("Midi : 3 100,00 € HT. Soir : 6 200,00 € HT");
    },
  );
  it("« CA par service », sans période", async () => {
    const b = await poser("CA par service");
    expect(b.titre).toBe("Ventes par service");
    expect(b.texte).toContain("Midi : 2 300,00 € HT. Soir : 4 600,00 € HT");
  });
});

describe("« Et par couvert ? » garde le montant demandé (C19-456)", () => {
  // Octobre : 465 couverts, 9 300 € HT, 3 720 € de charges.
  it.each([
    ["Dépenses d'octobre", "8,00 € HT, toutes charges comprises, pour 465 couverts"],
    ["Loyer d'octobre", "2,00 € HT par couvert, pour 465 couverts"],
    ["Marge brute d'octobre", "14,00 € HT de marge brute par couvert, pour 465 couverts"],
    ["Résultat d'octobre", "12,00 € HT par couvert, pour 465 couverts"],
  ])("%s", async (q, attendu) => {
    const b = await poser(q, "Et par couvert ?");
    expect(b.texte).toContain(attendu);
    expect(b.blocs).toBe(1);
  });
});

describe("« Compare les deux » après deux mois (C19-457, C19-458)", () => {
  it.each([
    ["Dépenses de novembre", "3 720,00 € de charges. C'est +3,3 % par rapport à novembre 2026"],
    ["Charges fixes de novembre", "930,00 € HT de charges fixes. C'est +3,3 % par rapport à novembre 2026"],
    ["Loyer de novembre", "930,00 € HT, contre 900,00 € pour novembre 2026"],
    ["Marge brute de novembre", "C'est +3,3 % par rapport à novembre 2026"],
  ])("%s", async (q, attendu) => {
    expect((await poser(q, "Et octobre ?", "Compare les deux")).texte).toContain(attendu);
  });
});

describe("Le coût d'un couvert ce mois-ci (C19-459)", () => {
  it("s'arrête au dernier jour de ventes reçu, des deux côtés", async () => {
    const b = await poser("Combien me coûte un couvert");
    // Du 1er au 23 décembre : 120 € de charges et 15 couverts par jour, soit 2 760 € et 345 couverts.
    expect(b.texte).toContain("8,00 € HT, toutes charges comprises, pour 345 couverts. Toutes charges : 2 760,00 €");
  });
});

describe("Les jours fériés (C19-460)", () => {
  it.each(["Ticket moyen jour férié", "Combien de couverts les jours fériés", "Couverts des jours fériés"])(
    "%s",
    async (q) => {
      const b = await poser(q);
      expect(b.titre).toBe("Couverts et ticket moyen des jours fériés");
      // Deux jours à 330 € TTC et 25 couverts ; les autres jours en comptent 15.
      expect(b.texte).toContain("13,20 € TTC par couvert en moyenne, 50 couverts en 2 jours fériés");
      expect(b.tableau?.lignes).toHaveLength(2);
      expect(b.blocs).toBe(1);
    },
  );
});

describe("Croissance, sorties d'argent et marge de sécurité (C19-462 à C19-464)", () => {
  it.each(["Croissance par rapport à octobre", "Ma croissance en novembre", "Croissance de novembre"])(
    "%s : les ventes",
    async (q) => {
      const b = await poser(q);
      expect(b.titre).toBe("Chiffre d'affaires");
      expect(b.blocs).toBe(1);
    },
  );
  it("« Croissance de mes charges » garde les charges", async () => {
    const b = await poser("Croissance de mes charges");
    expect(b.titre).toBe("Charges");
    expect(b.blocs).toBe(1);
  });
  it("« Combien je dois sortir d'ici la fin du mois » : les sorties prévues, et non les seules factures", async () => {
    const b = await poser("Combien je dois sortir d'ici la fin du mois");
    expect(b.titre).toBe("Sorties d'argent prévues");
    expect(b.blocs).toBe(1);
  });
  it("« Marge de sécurité » en novembre", async () => {
    const b = await poser("Ma marge de sécurité en novembre");
    // 9 000 € HT de ventes, 2 700 € de marchandises, 900 € de loyer : seuil 900 ÷ 0,7 = 1 285,71 €, marge 85,71 %.
    expect(b.titre).toBe("Seuil de rentabilité");
    expect(b.texte).toContain("Vos ventes peuvent baisser de 85,71 % avant de perdre de l'argent");
    expect(b.texte).toContain("1 285,71 € HT");
    expect(b.blocs).toBe(1);
  });
  it("« IS à payer » : l'impôt sur les bénéfices", async () => {
    expect((await poser("IS à payer")).titre).toBe("Impôt sur les bénéfices estimé");
  });
});

describe("Tour 178 : la suite reste sur le montant demandé (C19-465 à C19-468)", () => {
  it.each([
    ["Dépenses d'octobre", "3 600,00 € de charges. C'est −3,2 % par rapport à octobre 2026"],
    ["Marge brute d'octobre", "C'est −3,2 % par rapport à octobre 2026"],
    ["Coût matière d'octobre", "C'est −3,2 % par rapport à octobre 2026"],
  ])("%s, « et en novembre ? », puis « c'est mieux ? » (C19-466)", async (q, attendu) => {
    const b = await poser(q, "Et en novembre ?", "C'est mieux ?");
    expect(b.titre).not.toBe("Chiffre d'affaires");
    expect(b.texte).toContain(attendu);
  });
  it("« c'est mieux ? » juste après un mois : face au mois d'avant (C19-466)", async () => {
    expect((await poser("Dépenses de novembre", "C'est mieux ?")).texte).toContain(
      "C'est −3,2 % par rapport à octobre 2026",
    );
  });
  it("« compare les deux » après le seuil de rentabilité (C19-465)", async () => {
    const b = await poser("Seuil de rentabilité d'octobre", "Et novembre ?", "Compare les deux");
    // 900 ÷ 0,7 en novembre, 930 ÷ 0,7 en octobre.
    expect(b.texte).toContain("Il faut 1 285,71 € HT");
    expect(b.texte).toContain("Pour octobre 2026, il fallait 1 328,57 € HT");
  });
  it("« TVA à 10 % » garde son taux (C19-467)", async () => {
    const b = await poser("TVA à 10 % en octobre", "Et en novembre ?");
    expect(b.titre).toBe("TVA à 10 %");
    expect(b.texte).toContain("900,00 € de TVA à 10 %");
  });
  it("« Impôt sur les bénéfices » reste l'impôt (C19-468)", async () => {
    expect((await poser("Impôt sur les bénéfices d'octobre", "Et novembre ?")).titre).toBe(
      "Impôt sur les bénéfices estimé",
    );
  });
});
