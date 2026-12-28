/** Audit 360°, chantier 19, tours 171 à 173 : ticket moyen par jour et par service, charges et marge par couvert, records, factures d'un fournisseur (C19-449 à C19-454). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { type Reponse } from "@/lib/ialtair/reponse";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Chaque jour : le midi, 10 couverts et 110 € TTC (100 € HT) ; le soir, 5 couverts et 110 € TTC, 220 € le
// samedi. En octobre 2026, le midi rapporte 220 €. Chaque mois : loyer 930 € et marchandises 465 €.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let T: Awaited<ReturnType<typeof makeTenant>>;
/** Pose les questions l'une après l'autre et rend la dernière réponse. */
const poser = async (...questions: string[]) => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(T.ctx, q, vue, r?.contexte ?? null, new Date("2026-11-11T11:00:00Z"));
  const b = r!.blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " "), blocs: r!.blocs.length };
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour171");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour171 SAS" })).id;
  const establishmentId = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  const lignes: string[] = [];
  for (let t = Date.UTC(2025, 9, 1); t <= Date.UTC(2026, 10, 10); t += 86_400_000) {
    const jour = new Date(t).toISOString().slice(0, 10);
    const midi = jour.startsWith("2026-10") ? "220,00;10;200,00" : "110,00;10;100,00";
    const soir = new Date(t).getUTCDay() === 6 ? "220,00;10;200,00" : "110,00;10;100,00";
    lignes.push(
      `article;${jour};M-${jour};1;Midi;Cuisine;${midi};10;CB`,
      `article;${jour};S-${jour};1;Soir;Cuisine;${soir};5;CB`,
    );
  }
  const r = await importSalesFile(T.ctx, {
    establishmentId,
    fileName: "ventes.csv",
    today: "2026-11-11",
    content: [
      "type_ligne;date;reference;ligne;service;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement",
      ...lignes,
    ].join("\n"),
  });
  expect(r.ok).toBe(true);
  for (let i = 0; i < 14; i++) {
    const de = new Date(Date.UTC(2025, 9 + i, 1)).toISOString().slice(0, 10);
    const a = new Date(Date.UTC(2025, 10 + i, 0)).toISOString().slice(0, 10);
    for (const [category, label, montant] of [
      ["rent", "Loyer", "930.00"],
      ["food", "Marchandises", "465.00"],
    ] as const)
      await createExpense(T.ctx, {
        establishmentId,
        periodStart: de,
        periodEnd: a,
        dataStatus: "real_unvalidated",
        category,
        label,
        amountHt: montant,
        vatRate: "0",
      });
  }
  await db.insert(schema.pennylaneRecords).values(
    (
      [
        ["METRO FRANCE", "120.00"],
        ["Boucherie Martin", "80.00"],
        ["Boucherie Durand", "45.00"],
      ] as const
    ).map(([thirdParty, montant], i) => ({
      organizationId: T.org.id,
      establishmentId,
      kind: "supplier_invoice" as const,
      paymentStatus: "unpaid" as const,
      externalId: `f-${i}`,
      number: `F-${i}`,
      thirdParty,
      date: "2026-10-20",
      dueDate: "2026-11-05",
      amount: montant,
      remaining: montant,
      raw: { payment_status: "to_be_paid" },
    })),
  );
}, 60_000);
afterAll(async () => {
  await pool.end();
});

describe("Le ticket moyen de chaque jour et de chaque service (C19-449)", () => {
  it.each(["Quel jour j'ai le meilleur ticket moyen en septembre", "Ticket moyen par jour de la semaine en septembre"])(
    "%s",
    async (q) => {
      const b = await poser(q);
      expect(b.titre).toBe("Ticket moyen par jour de la semaine");
      // Samedi : 330 € pour 15 couverts. Les autres jours : 220 € pour 15.
      expect(b.texte).toContain("le plus haut : le samedi, 22,00 € TTC par couvert");
      expect(b.texte).toContain("14,67 € TTC par couvert");
      expect(b.blocs).toBe(1);
      expect(b.tableau?.lignes).toHaveLength(7);
    },
  );
  it("« quel jour de la semaine » : huit semaines, et non la semaine en cours", async () => {
    const b = await poser("Quel jour de la semaine a le ticket moyen le plus bas");
    expect(b.titre).toBe("Ticket moyen par jour de la semaine");
    expect(b.texte).toMatch(/^Votre ticket moyen le plus bas/);
    expect((b.aSavoir ?? []).join(" ")).toContain("8 dernières semaines");
  });
  it("« et en septembre ? » garde la question", async () => {
    const b = await poser("Quel jour j'ai le meilleur ticket moyen", "et en septembre ?");
    expect(b.texte).toContain("le samedi, 22,00 €");
  });
  it("une courte période : date par date", async () => {
    const b = await poser("Ticket moyen par jour la semaine dernière");
    expect(b.titre).toBe("Ticket moyen, jour par jour");
    expect(b.tableau?.lignes).toHaveLength(7);
  });
  it.each(["Ticket moyen par service en septembre", "Quel service a le meilleur ticket moyen en septembre"])(
    "%s",
    async (q) => {
      const b = await poser(q);
      // Midi : 110 € pour 10 couverts. Soir : 26 jours à 110 € et 4 samedis à 220 €, pour 150 couverts.
      expect(b.texte).toContain("11,00 € TTC par couvert le midi, contre 24,93 € le soir");
    },
  );
});

describe("Par couvert (C19-450, C19-451)", () => {
  it("les charges seules, et la suite les garde", async () => {
    const b = await poser("Charges par couvert en septembre");
    // 1 395 € pour 450 couverts.
    expect(b.texte).toMatch(/^Chiffre trop beau, des achats manquent\. Un couvert vous coûte environ 3,10 € HT/);
    expect(b.blocs).toBe(1);
    // 1 395 € pour 465 couverts.
    expect((await poser("Charges par couvert en septembre", "et en octobre ?")).texte).toContain("environ 3,00 € HT");
  });
  it("« loyer par couvert » : une seule réponse", async () => {
    const b = await poser("Loyer par couvert en octobre");
    expect(b.texte).toContain("Environ 2,00 € HT par couvert");
    expect(b.blocs).toBe(1);
  });
  it("la marge brute, et non le résultat", async () => {
    const b = await poser("Marge brute par couvert en septembre");
    expect(b.sujet).toBe("marge");
    // Ventes HT : 30 × 200 € + 4 × 100 € = 6 400 € ; moins 465 € de marchandises, pour 450 couverts.
    expect(b.texte).toContain("Environ 13,19 € HT de marge brute par couvert, pour 450 couverts");
  });
});

describe("Des ventes, et non des achats ni des plats (C19-452, C19-453)", () => {
  it.each([
    "Combien j'ai fait de plus que l'an dernier en octobre",
    "Combien j'ai fait en plus en octobre par rapport à l'an dernier",
  ])("%s", async (q) => {
    const b = await poser(q);
    expect(b.sujet).toBe("ca");
    expect(b.texte).toContain("de plus");
  });
  it("« combien j'ai fait de moins qu'en octobre »", async () => {
    const b = await poser("Combien j'ai fait de moins qu'en octobre");
    expect(b.sujet).toBe("ca");
    expect(b.texte).toContain("par rapport à octobre 2026");
  });
  it.each([
    ["Top 5 des jours en septembre", "Meilleures journées"],
    ["Top 3 des mois", "Ventes par mois"],
    ["Top 3 des semaines", "Ventes par semaine"],
  ])("%s", async (q, titre) => {
    const b = await poser(q);
    expect(b.titre).toBe(titre);
    expect(b.texte).toMatch(/^Dans l'ordre/);
  });
  it("« top 5 des plats » : toujours les plats", async () => {
    expect((await poser("Top 5 des plats en septembre")).sujet).toBe("meilleures_ventes");
  });
});

describe("Les factures à payer d'un seul fournisseur (C19-454)", () => {
  it.each([
    ["Factures en retard de paiement de Metro", "METRO FRANCE", "120,00"],
    ["Mes factures en retard de règlement chez Metro", "METRO FRANCE", "120,00"],
    ["Factures impayées Metro", "METRO FRANCE", "120,00"],
    ["Combien je dois à Boucherie Martin", "Boucherie Martin", "80,00"],
    ["Combien je dois encore à la boucherie Durand", "Boucherie Durand", "45,00"],
    ["Factures en retard de Boucherie Martin", "Boucherie Martin", "80,00"],
    ["Combien je dois à la boucherie", "Boucherie Durand et Boucherie Martin", "125,00"],
  ])("%s", async (q, fournisseur, montant) => {
    const b = await poser(q);
    expect(b.titre).toBe(`Factures à payer : ${fournisseur}`);
    expect(b.texte).toContain(`${montant} € TTC à payer`);
    expect(b.texte).toContain(`dont ${montant} € en retard`);
    expect(b.blocs).toBe(1);
  });

  it.each(["Mes factures en retard de paiement", "Factures en retard de novembre"])(
    "%s : tous les fournisseurs",
    async (q) => {
      const b = await poser(q);
      expect(b.titre).toBe("Factures à payer");
      expect(b.texte).toContain("245,00 € TTC à payer en 3 factures");
    },
  );
});
