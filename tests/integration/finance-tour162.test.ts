/** Audit 360°, chantier 19, tour 162 : dépenses, gains, heures et fréquentation, chacun avec son sujet (C19-428, C19-429). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement : 100 € HT et 4 couverts par jour du 1er août au 10 novembre 2026, loyer de 10 € par jour.
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let T: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (q: string) => {
  const b = (await repondre(T.ctx, q, vue, null, new Date("2026-11-11T11:00:00Z"))).blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour162");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour162 SAS" })).id;
  const establishmentId = (await createEstablishment(T.ctx, { companyId, name: "Le Café" })).id;
  const jours: string[] = [];
  for (let t = Date.UTC(2026, 7, 1); t <= Date.UTC(2026, 10, 10); t += 86_400_000)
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
  for (const [mois, n] of [
    ["2026-08", 31],
    ["2026-09", 30],
    ["2026-10", 31],
    ["2026-11", 30],
  ] as const)
    await createExpense(T.ctx, {
      establishmentId,
      periodStart: `${mois}-01`,
      periodEnd: `${mois}-${n}`,
      dataStatus: "real_unvalidated",
      category: "rent",
      label: "Loyer",
      amountHt: `${n}0.00`,
      vatRate: "0",
    });
});
afterAll(async () => {
  await pool.end();
});

describe("Dépenser et gagner ne sont pas vendre (C19-428)", () => {
  it.each([
    "Combien je dépense en moyenne chaque semaine ?",
    "Je dépense combien par semaine en moyenne",
    "Dépenses moyennes par semaine",
  ])("%s", async (q) => {
    const b = await poser(q);
    expect(b.titre).toBe("Charges, semaine par semaine");
    expect(b.texte).toMatch(/^70,00 € HT par semaine en moyenne/);
  });
  it.each(["Combien je gagne en moyenne par semaine ?", "Je gagne combien chaque semaine en moyenne"])(
    "%s",
    async (q) => {
      const b = await poser(q);
      expect(b.titre).toBe("Résultat estimé, semaine par semaine");
      expect(b.texte).toMatch(/^630,00 € par semaine en moyenne/);
    },
  );
  it("par jour : les charges, et non les couverts", async () => {
    expect((await poser("Combien je dépense en moyenne par jour ?")).texte).toMatch(/^Environ 10,00 € HT par jour/);
  });
});

describe("Les heures et la fréquentation (C19-429)", () => {
  it.each([
    "Heures moyennes par semaine de mes salariés",
    "Combien d'heures font mes salariés par semaine ?",
    "Combien d'heures par semaine en moyenne",
  ])("%s", async (q) => {
    expect((await poser(q)).titre).toBe("Heures de travail");
  });
  it("le maximum légal garde sa réponse", async () => {
    expect((await poser("Durée maximale par semaine")).titre).toBe("Durée maximale par semaine");
  });
  it.each([
    "Évolution de la fréquentation depuis septembre",
    "Comment évolue ma clientèle depuis septembre ?",
    "Évolution du nombre de clients depuis septembre",
  ])("%s", async (q) => {
    const b = await poser(q);
    expect(b.titre).toBe("Couverts, mois par mois");
    expect(b.texte).toContain("Le mois le plus haut : octobre 2026, 124 couverts. Le plus bas : septembre 2026, 120");
  });
});
