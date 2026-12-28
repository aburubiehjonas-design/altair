/** Audit 360°, chantier 19, tours 167 et 168 : les questions qui s'enchaînent, les tableaux par semaine, un résultat sans achat (C19-442 à C19-445). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { type Reponse } from "@/lib/ialtair/reponse";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Ventes : 200 € HT par jour en 2025, 400 € en 2026, moitié à 10 %, moitié à 20 %.
// Chaque mois : loyer 600 € en 2025 et 900 € en 2026, énergie 300 €, frais bancaires 60 €.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let T: Awaited<ReturnType<typeof makeTenant>>;
/** Pose les questions l'une après l'autre et rend la dernière réponse. */
const poser = async (...questions: string[]) => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(T.ctx, q, vue, r?.contexte ?? null, new Date("2026-11-11T11:00:00Z"));
  const b = r!.blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour167");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour167 SAS" })).id;
  const establishmentId = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  const lignes: string[] = [];
  for (let t = Date.UTC(2025, 0, 1); t <= Date.UTC(2026, 10, 10); t += 86_400_000) {
    const jour = new Date(t).toISOString().slice(0, 10);
    const [a, b] = jour < "2026" ? ["110,00", "120,00"] : ["220,00", "240,00"];
    lignes.push(`${jour};A-${jour};Cuisine;${a};10;;4;CB`, `${jour};B-${jour};Vins;${b};20;;0;CB`);
  }
  const r = await importSalesFile(T.ctx, {
    establishmentId,
    fileName: "ventes.csv",
    today: "2026-11-11",
    content: ["date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement", ...lignes].join("\n"),
  });
  expect(r.ok).toBe(true);
  for (let i = 0; i < 23; i++) {
    const de = new Date(Date.UTC(2025, i, 1)).toISOString().slice(0, 10);
    const a = new Date(Date.UTC(2025, i + 1, 0)).toISOString().slice(0, 10);
    for (const [category, label, montant] of [
      ["rent", "Loyer", i < 12 ? "600.00" : "900.00"],
      ["energy", "Électricité", "300.00"],
      ["bank_fees", "Frais bancaires", "60.00"],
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
}, 60_000);
afterAll(async () => {
  await pool.end();
});

describe("« Et l'an dernier ? » garde le tableau (C19-442)", () => {
  it.each(["CA par mois", "Meilleur mois"])("%s", async (q) => {
    const b = await poser(q, "et l'an dernier ?");
    expect(b.titre).toBe("Ventes par mois");
    expect(b.texte).toContain("2025 (6 200,00 € HT), le plus faible février 2025 (5 600,00 € HT)");
  });
  it.each([
    ["Bénéfice par mois", "Résultat estimé, mois par mois"],
    ["TVA par mois", "TVA des ventes, mois par mois"],
    ["Ticket moyen par mois", "Ticket moyen, mois par mois"],
  ])("%s", async (q, titre) => {
    const b = await poser(q, "et l'an dernier ?");
    expect(b.titre).toBe(titre);
    expect(JSON.stringify(b.tableau)).toContain("2025");
    expect(JSON.stringify(b.tableau)).not.toContain("2026");
  });
  it("« ventes par canal », puis un autre mois : encore les canaux", async () => {
    expect((await poser("Ventes par canal en octobre", "et en septembre ?")).titre).toBe("Ventes par canal");
  });
  it("« et la carte ? », puis un autre mois : encore la carte", async () => {
    const b = await poser("Moyens de paiement en octobre", "et la carte ?", "et en septembre ?");
    expect(b.texte).toContain("en carte bancaire");
  });
});

describe("Les tableaux par semaine (C19-443)", () => {
  it.each([
    ["Dépenses par semaine", "Charges, semaine par semaine"],
    ["Bénéfice par semaine", "Résultat estimé, semaine par semaine"],
  ])("%s", async (q, titre) => {
    expect((await poser(q)).titre).toBe(titre);
  });
  it("chez un fournisseur : jamais les ventes", async () => {
    expect((await poser("Dépenses par semaine chez Metro")).sujet).toBe("achats");
  });
});

describe("« Et celui d'avant ? » après un trimestre (C19-444)", () => {
  it("recule d'un trimestre à la fois", async () => {
    const T3 = "CA du trimestre dernier";
    expect((await poser(T3, "et celui d'avant ?")).texte).toContain("36 400,00 € HT");
    expect((await poser(T3, "et celui d'avant ?", "et le trimestre d'avant ?")).texte).toContain("36 000,00 € HT");
  });
});

it("un bénéfice sans aucun achat connu prévient avant le chiffre (C19-445)", async () => {
  expect((await poser("Bénéfice d'hier")).texte).toMatch(/^Chiffre trop beau, aucun achat n'est connu\./);
});
