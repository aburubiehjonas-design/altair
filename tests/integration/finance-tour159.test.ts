/** Audit 360°, chantier 19, tours 159 et 160 : une moyenne est une moyenne (C19-421 à C19-424). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement : 100 € HT et 4 couverts par jour du 1er septembre au 10 novembre 2026.
// Loyer 300 €, puis 600 € en octobre et 9 000 € en novembre, mois en cours qui n'entre dans aucune moyenne.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let T: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (...questions: string[]) => {
  let r: Awaited<ReturnType<typeof repondre>> | null = null;
  for (const q of questions) r = await repondre(T.ctx, q, vue, r?.contexte ?? null, new Date("2026-11-11T11:00:00Z"));
  const { blocs } = r!;
  return blocs.map((b) => ({ ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") }));
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour159");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour159 SAS" })).id;
  const establishmentId = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  const jours: string[] = [];
  for (let t = Date.UTC(2026, 8, 1); t <= Date.UTC(2026, 10, 10); t += 86_400_000)
    jours.push(new Date(t).toISOString().slice(0, 10));
  const r = await importSalesFile(T.ctx, {
    establishmentId,
    fileName: "ventes.csv",
    today: "2026-11-11",
    content: [
      "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement",
      ...jours.map((d) => `${d};T-${d};Cuisine;110,00;10;;4;CB`),
    ].join("\n"),
  });
  expect(r.ok).toBe(true);
  for (const [mois, fin, amountHt] of [
    ["09", "30", "300.00"],
    ["10", "31", "600.00"],
    ["11", "30", "9000.00"],
  ] as const)
    await createExpense(T.ctx, {
      establishmentId,
      periodStart: `2026-${mois}-01`,
      periodEnd: `2026-${mois}-${fin}`,
      dataStatus: "real_unvalidated",
      category: "rent",
      label: "Loyer",
      amountHt,
      vatRate: "0",
    });
});
afterAll(async () => {
  await pool.end();
});

describe("Les moyennes par mois", () => {
  // (300 + 600) / 2, sans novembre qui n'est pas fini.
  it.each([
    "Charges moyennes par mois",
    "Dépenses moyennes par mois cette année",
    "Loyer moyen par mois",
    "Je dépense combien en moyenne ?",
    "Combien je dépense en moyenne par mois ?",
  ])("%s", async (q) => {
    const blocs = await poser(q);
    expect(blocs).toHaveLength(1);
    expect(blocs[0]!.texte).toMatch(/^450,00 € HT par mois en moyenne, sur 2 mois finis\. /);
  });
  it("les couverts : (30 + 31) × 4 / 2", async () => {
    const blocs = await poser("Couverts moyens par mois");
    expect(blocs.map((b) => b.sujet)).toEqual(["couverts"]);
    expect(blocs[0]!.texte).toMatch(/^122 couverts par mois en moyenne, sur 2 mois finis\. /);
  });
  it("le bénéfice laisse aussi le mois en cours de côté (C19-422)", async () => {
    // (3 000 − 300 + 3 100 − 600) / 2
    for (const q of ["Bénéfice moyen par mois", "Bénéfice moyen par mois cette année"])
      expect((await poser(q))[0]!.texte).toMatch(/^2 600,00 € par mois en moyenne, sur 2 mois finis\. /);
  });
  it("sans mois fini : pas de moyenne inventée", async () => {
    expect((await poser("Charges moyennes par mois du 1er juin au 31 juillet 2026"))[0]!.texte).toMatch(
      /je ne peux pas faire de moyenne/,
    );
  });
  // Loyer d'octobre : 600 / 31 par jour ; de septembre : 300 / 30. Du 5 au 25 octobre, trois semaines entières.
  it("par semaine : les semaines entières, du lundi au dimanche (C19-423)", async () => {
    for (const [q, dit] of [
      ["Charges moyennes par semaine du 5 au 25 octobre 2026", "135,48 € HT"],
      ["Bénéfice moyen par semaine du 5 au 25 octobre 2026", "564,52 €"],
    ] as const) {
      const [b] = await poser(q);
      expect(b!.texte.startsWith(`${dit} par semaine en moyenne, sur 3 semaines finies. `), `${q} : ${b!.texte}`).toBe(
        true,
      );
    }
  });
  it("« sur 2 mois », « la moyenne de mes charges », la TVA (C19-423)", async () => {
    expect((await poser("Charges moyennes sur 2 mois"))[0]!.texte).toMatch(/^450,00 € HT par mois en moyenne/);
    expect((await poser("La moyenne de mes charges"))[0]!.texte).toMatch(/^450,00 € HT par mois en moyenne/);
    expect((await poser("Quel est mon résultat moyen sur 2 mois"))[0]!.texte).toMatch(/^2 600,00 € par mois/);
    // (300 + 310) / 2, sans les ventes par mois en plus.
    const tva = await poser("TVA moyenne par mois");
    expect(tva.map((b) => b.sujet)).toEqual(["tva"]);
    expect(tva[0]!.texte).toMatch(/^305,00 € par mois en moyenne, sur 2 mois finis\. /);
  });
  it("« et la marge ? », « et par semaine ? » restent des moyennes (C19-424)", async () => {
    expect((await poser("Bénéfice moyen par mois", "et les charges ?"))[0]!.texte).toMatch(/^450,00 € HT par mois/);
    expect((await poser("Charges moyennes par mois", "et le bénéfice ?"))[0]!.texte).toMatch(/^2 600,00 € par mois/);
    expect((await poser("Charges moyennes par mois", "et par semaine ?"))[0]!.texte).toMatch(/ par semaine en moyenne/);
  });
});
