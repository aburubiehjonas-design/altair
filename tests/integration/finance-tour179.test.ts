/** Audit 360°, chantier 19, tour 179 : trimestres, semestres et ventes manquantes au 1er janvier (C19-469 à C19-473). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement : 100 € HT par jour en 2025, 200 € HT par jour en 2026, jusqu'au 10 décembre seulement.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let T: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (jour: string, ...questions: string[]) => {
  let avant: Awaited<ReturnType<typeof repondre>>["contexte"] | null = null;
  let bloc;
  for (const q of questions) {
    const r = await repondre(T.ctx, q, vue, avant, new Date(`${jour}T11:00:00Z`));
    avant = r.contexte;
    bloc = r.blocs[0]!;
  }
  return { ...bloc!, texte: bloc!.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour179");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour179 SAS" })).id;
  const establishmentId = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  const lignes: string[] = [];
  for (let d = "2025-01-01"; d <= "2026-12-10"; d = addDaysIso(d, 1))
    lignes.push(`${d};T-${d};Cuisine;${d < "2026" ? "110,00" : "220,00"};10;;4;CB`);
  const r = await importSalesFile(T.ctx, {
    establishmentId,
    fileName: "ventes.csv",
    today: "2027-01-04",
    content: ["date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement", ...lignes].join("\n"),
  });
  expect(r.ok).toBe(true);
  await createExpense(T.ctx, {
    establishmentId,
    periodStart: "2026-12-01",
    periodEnd: "2026-12-31",
    dataStatus: "real_unvalidated",
    category: "rent",
    label: "Loyer",
    amountHt: "310.00",
    vatRate: "0",
  });
}, 120_000);
afterAll(async () => {
  await pool.end();
});

describe("Trimestres et semestres", () => {
  it.each(["CA du trimestre", "CA de ce trimestre", "CA du premier trimestre", "CA du semestre"])(
    "« %s » le 1er janvier : la période en cours, et non une prévision (C19-469)",
    async (q) => {
      const b = await poser("2027-01-01", q);
      expect(b.titre).toBe("Chiffre d'affaires");
      expect(b.texte).toContain("Je n'ai aucune vente");
    },
  );
  it("« CA des 3 prochains mois » reste une prévision (C19-469)", async () => {
    expect((await poser("2027-01-01", "CA des 3 prochains mois")).titre).toBe("Prévision du chiffre d'affaires");
  });
  it("« CA du semestre » : depuis le 1er juillet, et non le mois (C19-470)", async () => {
    // Du 1er juillet au 30 novembre : 153 jours à 200 €.
    expect((await poser("2026-12-01", "CA du semestre")).texte).toContain("30 600,00 € HT");
    // « Du semestre 2025 », sans dire lequel : toute l'année 2025, 365 jours à 100 €.
    expect((await poser("2026-12-01", "CA du semestre 2025")).texte).toContain("36 500,00 € HT");
  });
  it("« CA par semestre » compare les semestres finis (C19-471)", async () => {
    const attendu =
      "Le meilleur : 1er semestre 2026, 36 200,00 € HT. Le plus faible : 1er semestre 2025, 18 100,00 € HT.";
    for (const b of [
      await poser("2026-12-01", "CA par semestre"),
      await poser("2026-12-01", "CA par trimestre", "Et par semestre ?"),
    ]) {
      expect(b.titre).toBe("Ventes par semestre");
      expect(b.texte).toBe(attendu);
      expect(b.tableau?.lignes.at(-1)?.[0]).toBe("2e semestre 2026 (incomplet)");
    }
  });
  it("« CA par trimestre » en janvier : depuis l'an dernier, sans classer celui qui est coupé (C19-471, C19-472)", async () => {
    const b = await poser("2027-01-04", "CA par trimestre");
    // 92 jours l'été, 90 jours l'hiver, à 200 € ; le quatrième s'arrête au 10 décembre.
    expect(b.texte).toBe(
      "Le meilleur : 3e trimestre 2026, 18 400,00 € HT. Le plus faible : 1er trimestre 2026, 18 000,00 € HT.",
    );
    expect(b.tableau?.lignes.at(-1)?.[0]).toBe("4e trimestre 2026 (incomplet)");
  });
});

describe("Un mois fini dont les dernières ventes manquent", () => {
  it("il n'est pas « le plus faible » (C19-472)", async () => {
    const { texte } = await poser("2027-01-04", "CA par mois");
    expect(texte).toContain("le plus faible février 2026 (5 600,00 € HT)");
  });
  it("le résultat le dit avant le chiffre (C19-473)", async () => {
    // 10 jours à 200 €, moins le loyer du mois.
    const { texte } = await poser("2027-01-04", "Résultat de décembre");
    expect(texte).toContain("Ventes reçues jusqu'au 10/12/2026 seulement.");
    expect(texte).toContain("1 690,00 €");
  });
  it("demandé six mois plus tard, sans vente depuis, il le dit encore (C19-474)", async () => {
    const { texte } = await poser("2027-07-01", "Résultat de décembre 2026");
    expect(texte).toContain("Ventes reçues jusqu'au 10/12/2026 seulement.");
  });
  it("un mois complet n'a pas cette phrase (C19-473)", async () => {
    expect((await poser("2027-01-04", "Résultat de novembre")).texte).not.toContain("Ventes reçues");
  });
});

describe("Tour 182 : un montant par trimestre ou par semestre (C19-475)", () => {
  // 110 € TTC par jour en 2025, 220 € en 2026, à 10 % : 10 € puis 20 € de TVA par jour.
  it("« TVA par trimestre » : la TVA de chaque trimestre, et non les ventes", async () => {
    const b = await poser("2026-12-01", "TVA par trimestre");
    expect(b.titre).toBe("TVA des ventes, trimestre par trimestre");
    expect(b.texte).toContain("Le trimestre le plus haut : 3e trimestre 2026, 1 840,00 €.");
    expect(b.texte).toContain("Le plus bas : 1er trimestre 2026, 1 800,00 €.");
    expect(b.tableau?.lignes.at(-1)?.[0]).toBe("4e trimestre 2026 (incomplet)");
  });
  it("« couverts par semestre » compare les semestres finis", async () => {
    // 4 couverts par jour, 181 puis 184 jours.
    const { texte } = await poser("2026-12-01", "Couverts par semestre");
    expect(texte).toContain("Le semestre le plus haut : 2e semestre 2025, 736 couverts.");
  });
  it.each([
    [["TVA par mois", "Et par trimestre ?"], "TVA des ventes, trimestre par trimestre"],
    [["TVA de novembre", "Et par semestre ?"], "TVA des ventes, semestre par semestre"],
    [["CA par trimestre", "Et la TVA ?"], "TVA des ventes, trimestre par trimestre"],
    [["TVA par trimestre", "Et le CA ?"], "Ventes par trimestre"],
    [["Couverts par mois", "Et par trimestre ?"], "Couverts, trimestre par trimestre"],
    // C19-476 : « par mois » aussi garde son découpage.
    [["Couverts par mois", "Et la TVA ?"], "TVA des ventes, mois par mois"],
    [["CA par mois", "Et les couverts ?"], "Couverts, mois par mois"],
    [["TVA par mois", "Et le CA ?"], "Ventes par mois"],
  ])("%s", async (questions, titre) => {
    expect((await poser("2026-12-01", ...questions)).titre).toBe(titre);
  });
  it("« par trimestre en 2025 », puis « et par semestre ? » : encore 2025", async () => {
    const { texte } = await poser("2026-12-01", "TVA par trimestre en 2025", "Et par semestre ?");
    expect(texte).toContain("2e semestre 2025, 1 840,00 €");
    expect(texte).not.toContain("2026");
  });
  it("un trimestre sans ses dernières ventes n'est pas « le plus bas »", async () => {
    const { texte } = await poser("2027-01-04", "TVA par trimestre");
    expect(texte).toContain("Le plus bas : 1er trimestre 2026, 1 800,00 €.");
    expect(texte).not.toContain("4e trimestre 2026");
  });
  it.each([
    ["La TVA de chaque trimestre", "TVA des ventes, trimestre par trimestre"],
    ["Couverts de chaque semestre", "Couverts, semestre par semestre"],
    ["TVA de chaque mois", "TVA des ventes, mois par mois"],
  ])("« %s » : le tableau, sans dire qu'il manque quelque chose (C19-477)", async (q, titre) => {
    const b = await poser("2026-12-01", q);
    expect(b.titre).toBe(titre);
    expect(b.texte).not.toContain("isoler");
  });
});
