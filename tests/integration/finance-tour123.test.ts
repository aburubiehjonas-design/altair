/** Audit 360°, chantier 19, tours 123 et 124 : commissions, jour du seuil, clients gagnés ou perdus quand les prix changent (C19-346 à C19-351). */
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
  T = await makeTenant("Tour123");
  const establishmentId = (
    await createEstablishment(T.ctx, {
      companyId: (await createCompany(T.ctx, { legalName: "Tour SAS" })).id,
      name: "Café Tour",
    })
  ).id;
  // 2 000 € HT par jour du 1er octobre au 23 décembre 2026, TVA à 10 %.
  const lignes = ["date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement"];
  for (let t = Date.UTC(2026, 9, 1); t <= Date.UTC(2026, 11, 23); t += 86_400_000) {
    const j = new Date(t).toISOString().slice(0, 10);
    lignes.push(`${j};T${j};Plats;2200.00;10;10;CB`);
  }
  const imp = await importSalesFile(T.ctx, {
    establishmentId,
    fileName: "ventes.csv",
    content: lignes.join("\n"),
    today: "2026-12-24",
  });
  expect(imp.ok).toBe(true);
  // Novembre : 60 000 € de ventes, 15 000 € de marchandises, 1 800 € de commissions : il reste 72 € sur 100 € vendus.
  for (const [category, amountHt] of [
    ["food", "15000"],
    ["rent", "9000"],
    ["payroll", "30000"],
    ["bank_fees", "600"],
    ["platform_commissions", "1200"],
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

describe("commissions", () => {
  it.each([
    "combien les commissions m'ont coûté en novembre",
    "combien j'ai payé de commissions en novembre",
    "total des commissions du mois dernier",
  ])("%s : cartes et plateformes réunies, puis séparées", async (q) => {
    const b = await poser(q);
    expect(b.texte).toContain("Commissions et frais bancaires : 1 800,00 € HT");
    expect(b.texte).toContain("600,00 €");
    expect(b.texte).toContain("1 200,00 €");
  });

  it("les plateformes seules, les frais bancaires seuls", async () => {
    expect((await poser("commissions des plateformes en novembre")).texte).toContain("1 200,00 € HT");
    expect((await poser("frais bancaires de novembre")).texte).toContain("600,00 € HT");
  });
});

describe("jour où les charges sont couvertes", () => {
  it.each([
    "à quelle date je couvre mes charges",
    "à partir de quand je gagne de l'argent dans le mois",
    "quand est-ce que je commence à gagner de l'argent ce mois-ci",
  ])("%s : le seuil de rentabilité", async (q) => {
    expect((await poser(q)).titre).toBe("Seuil de rentabilité");
  });

  it("« quand est-ce que je commence demain » reste une question de planning", async () => {
    expect((await poser("quand est-ce que je commence demain")).titre).toBe("Mon planning");
  });
});

describe("clients quand les prix changent", () => {
  it("5 % moins cher : 5 ÷ (72 − 5) = 7,5 % de clients en plus", async () => {
    expect((await poser("si je baisse mes prix de 5 % combien de clients en plus il me faut")).texte).toContain(
      "environ 7,5 % de clients en plus, d'après votre marge de novembre 2026",
    );
  });

  it("5 % plus cher : 5 ÷ (72 + 5) = 6,5 % de clients en moins", async () => {
    expect((await poser("si j'augmente mes prix de 5 % combien de clients je peux perdre")).texte).toContain(
      "environ 6,5 % de clients en moins",
    );
  });

  it("80 % moins cher : aucun nombre de clients ne suffit", async () => {
    expect((await poser("si je baisse mes prix de 80 % combien de clients en plus")).texte).toContain(
      "aucun nombre de clients ne la rattrape",
    );
  });
});

describe("tour 124", () => {
  it.each(["évolution du ca sur un an", "évolution des ventes par rapport à l'an dernier"])(
    "%s : l'année en cours, et non un mois face à janvier",
    async (q) => {
      // 84 jours à 2 000 €, du 1er octobre au 23 décembre.
      expect((await poser(q)).texte).toContain("168 000,00 € HT");
    },
  );

  it("« meilleur restaurant en marge » parle de la marge", async () => {
    expect((await poser("quel est le meilleur restaurant en marge")).titre).toContain("Marge");
  });

  it("« dépenses non catégorisées » : les opérations à classer", async () => {
    expect((await poser("dépenses non catégorisées")).sujet).toBe("tresorerie");
  });
});
