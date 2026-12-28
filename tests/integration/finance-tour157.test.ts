/** Audit 360°, chantier 19, tour 157 : l'année qui vient de finir (C19-418, C19-419). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement : 110 € TTC chaque jour de décembre 2025, et jusqu'au 23 décembre 2026 seulement.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let T: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (q: string, jour: string) => {
  const b = (await repondre(T.ctx, q, vue, null, new Date(`${jour}T11:00:00Z`))).blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};
const jours = (an: number, dernier: number) =>
  Array.from({ length: dernier }, (_, i) => `${an}-12-${String(i + 1).padStart(2, "0")}`);

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour157");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour157 SAS" })).id;
  const establishmentId = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  const r = await importSalesFile(T.ctx, {
    establishmentId,
    fileName: "decembre.csv",
    today: "2027-01-04",
    content: [
      "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement",
      ...[...jours(2025, 31), ...jours(2026, 23)].map((d) => `${d};T-${d};Cuisine;110,00;10;;4;CB`),
    ].join("\n"),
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
});
afterAll(async () => {
  await pool.end();
});

describe("Le passage à la nouvelle année", () => {
  it.each(["2027-01-01", "2027-01-04", "2027-01-15"])(
    "le %s, décembre sans ses derniers jours se compare à la même durée (C19-419)",
    async (jour) => {
      const { texte } = await poser("CA de décembre 2026 par rapport à décembre 2025", jour);
      expect(texte).toContain("2 300,00 € HT");
      // 23 jours à 100 € contre 23 jours à 100 €, et non contre 31.
      expect(texte).not.toMatch(/−\d/);
    },
  );
  it("le bénéfice de décembre garde les charges du mois entier (C19-419)", async () => {
    // 2 300 − 310
    expect((await poser("Bénéfice de décembre 2026", "2027-01-04")).texte).toContain("1 990,00 €");
  });
  it("« Bilan de l'année » les premiers jours de janvier : celle qui vient de finir (C19-418)", async () => {
    expect((await poser("Bilan de l'année", "2027-01-04")).texte).toContain("2 300,00 € HT");
    expect((await poser("Bénéfice de l'année", "2027-01-04")).portee).toContain("2026");
    expect((await poser("CA de cette année", "2027-01-04")).texte).toContain("aucune vente");
    expect((await poser("CA de l'année", "2027-01-15")).texte).toContain("aucune vente");
  });
});
