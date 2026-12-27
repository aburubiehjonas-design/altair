/** Audit 360°, chantier 19, tour 118 : périodes comparées, effet d'une baisse des ventes, taux de charges (C19-338 à C19-341). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let T: Tenant;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ").replace(/\u2212/g, "-");
const poser = async (q: string) => {
  const r = await repondre(T.ctx, q, vue, null, NOW);
  return { ...r.blocs[0]!, texte: plat(r.blocs[0]!.texte), n: r.blocs.length };
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour118");
  const establishmentId = (
    await createEstablishment(T.ctx, {
      companyId: (await createCompany(T.ctx, { legalName: "Tour SAS" })).id,
      name: "Café Tour",
    })
  ).id;
  // 1 000 € HT par jour en 2026 de juin à août, 2 000 € HT de septembre au 23 décembre, TVA à 10 %.
  const lignes = ["date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement"];
  for (let t = Date.UTC(2026, 5, 1); t <= Date.UTC(2026, 11, 23); t += 86_400_000) {
    const j = new Date(t).toISOString().slice(0, 10);
    lignes.push(`${j};T${j};Plats;${j < "2026-09-01" ? "1100.00" : "2200.00"};10;10;CB`);
  }
  const imp = await importSalesFile(T.ctx, {
    establishmentId,
    fileName: "ventes.csv",
    content: lignes.join("\n"),
    today: "2026-12-24",
  });
  expect(imp.ok).toBe(true);
  // Novembre : 60 000 € de ventes, 15 000 € de marchandises, 39 000 € de charges fixes, donc 6 000 € de résultat.
  for (const [category, amountHt] of [
    ["food", "15000"],
    ["rent", "9000"],
    ["payroll", "30000"],
  ] as const)
    await createExpense(T.ctx, {
      establishmentId,
      category,
      label: `Fictif ${category}`,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      amountHt,
      vatRate: "0",
      dataStatus: "provisional",
      recurrence: "none",
    } as Parameters<typeof createExpense>[1]);
});
afterAll(async () => {
  await pool.end();
});

describe("périodes comparées", () => {
  it.each([
    "ca des 3 derniers mois par rapport aux 3 mois d'avant",
    "ca des 3 derniers mois comparé aux 3 mois précédents",
    "de combien mon ca a augmenté en 3 mois",
  ])("%s : trois mois face à trois mois", async (q) => {
    // 91 jours à 2 000 € face à 92 jours à 1 000 €.
    const b = await poser(q);
    expect(b.texte).toContain("182 000,00 € HT");
    expect(b.texte).toContain("90 000,00 € HT de plus");
  });
});

describe("effet d'une baisse des ventes sur le résultat", () => {
  it("retire la marge des ventes perdues, sans toucher aux charges fixes", async () => {
    // 60 000 € × 10 % × 75 % de marge = 4 500 € de moins.
    const b = await poser("si mon ca baisse de 10 % est-ce que je perds de l'argent");
    expect(b.texte).toContain("Votre résultat serait d'environ 1 500,00 € sur le mois, au lieu de 6 000,00 €");
    expect(b.texte).not.toContain("vous perdriez");
  });
  it("dit la perte", async () => {
    const b = await poser("si mon ca baisse de 20 % est-ce que je perds de l'argent");
    expect(b.texte).toContain("environ -3 000,00 € sur le mois");
    expect(b.texte).toContain("vous perdriez de l'argent");
  });
  it("sans parler du résultat, garde l'effet sur les ventes", async () => {
    expect((await poser("si mon ca baisse de 10 %")).texte).toMatch(/^Avec 10 % de ventes en moins/);
  });
});

describe("charges, trésorerie et limites", () => {
  it("le taux de charges de novembre", async () => {
    expect((await poser("taux de charges de novembre")).texte).toContain(
      "54 000,00 € de charges, soit 90,0 % du CA HT",
    );
  });
  it("« combien puis-je sortir » parle de la banque", async () => {
    expect((await poser("combien d'argent puis-je sortir sans risque")).titre).not.toContain("Sorties");
  });
  it.each([
    ["export comptable de novembre", "Exporter des données"],
    ["combien de jours de stock il me reste", "Rotation du stock"],
  ])("%s", async (q, titre) => {
    expect((await poser(q)).titre).toBe(titre);
  });
  it("le loyer face au CA : une seule réponse", async () => {
    expect((await poser("combien coûte mon loyer par rapport à mon ca")).n).toBe(1);
  });
});
