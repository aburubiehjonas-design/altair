/** Audit 360°, chantier 19, tour 114 : objectif annuel, mois et trimestres rentables, trésorerie à venir (C19-332 à C19-337). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let T: Tenant, est: string;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const poser = async (q: string) => {
  const b = (await repondre(T.ctx, q, vue, null, NOW)).blocs[0]!;
  return { ...b, texte: plat(b.texte) };
};
const objectifs = (mois: number[], annee: number) =>
  db.insert(schema.monthlyBudgets).values(
    mois.map((m) => ({
      organizationId: T.ctx.organizationId,
      establishmentId: est,
      month: `${annee}-${String(m).padStart(2, "0")}-01`,
      revenueHt: "1000.00",
      createdBy: T.ctx.userId,
    })),
  );

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Tour114");
  est = (
    await createEstablishment(T.ctx, {
      companyId: (await createCompany(T.ctx, { legalName: "Tour SAS" })).id,
      name: "Café Tour",
    })
  ).id;
  // Une vente par mois, TVA à 10 % : 100 € HT × le numéro du mois ; en 2025, 10 € HT × le numéro du mois.
  const lignes = ["date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement"];
  for (const [an, base] of [
    [2025, 11],
    [2026, 110],
  ] as const)
    for (let m = 1; m <= 12; m++)
      lignes.push(`${an}-${String(m).padStart(2, "0")}-10;T${an}${m};Plats;${base * m}.00;10;1;CB`);
  const imp = await importSalesFile(T.ctx, {
    establishmentId: est,
    fileName: "ventes.csv",
    content: lignes.join("\n"),
    today: "2026-12-24",
  });
  expect(imp.ok).toBe(true);
  // Un loyer en 2025 : sans aucune charge, aucun résultat ne peut être estimé.
  await createExpense(T.ctx, {
    establishmentId: est,
    category: "rent",
    label: "Loyer fictif",
    periodStart: "2025-01-01",
    periodEnd: "2025-12-31",
    amountHt: "365",
    vatRate: "20",
    dataStatus: "real_unvalidated",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("objectif de l'année", () => {
  it("dit qu'aucun objectif n'est fixé pour l'année, et non pour le mois", async () => {
    const b = await poser("objectif de l'année");
    expect(b.titre).toBe("Objectif de l'année 2026");
    expect(b.texte).toBe("Aucun objectif de chiffre d'affaires n'est fixé pour 2026.");
  });
  it("dit les mois qui manquent, sans total partiel", async () => {
    await objectifs([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 2026);
    const b = await poser("à combien je suis de mon objectif annuel");
    expect(b.texte).toContain("2 mois sans objectif (novembre 2026, décembre 2026)");
    expect(b.texte).toContain("7 800,00 € HT réalisés depuis janvier");
  });
  it("compare l'année entière au réalisé", async () => {
    await objectifs([11, 12], 2026);
    const b = await poser("à combien je suis de mon objectif annuel");
    expect(b.texte).toBe("7 800,00 € HT réalisés sur 12 000,00 € pour l'année, jusqu'à hier. Il reste 4 200,00 €.");
  });
  it("une année finie dit ce qui a manqué", async () => {
    await objectifs([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 2025);
    expect((await poser("objectif de 2025")).texte).toBe(
      "780,00 € HT réalisés sur 12 000,00 € pour l'année. Il a manqué 11 220,00 €.",
    );
  });
  it("le mois garde sa réponse", async () => {
    expect((await poser("objectif du mois")).titre).toBe("Objectif du mois");
  });
});

describe("mois et trimestres rentables", () => {
  it.each(["quel mois a été le plus rentable", "quel mois a été le moins rentable", "mois le moins rentable"])(
    "%s : le résultat, et non les ventes",
    async (q) => {
      expect((await poser(q)).titre).toBe("Résultat estimé, mois par mois");
    },
  );
  it("montre le résultat de chaque trimestre de l'année dite", async () => {
    const b = await poser("quel trimestre a été le plus rentable en 2025");
    expect(b.titre).toBe("Résultat estimé, trimestre par trimestre");
    expect(b.tableau?.lignes.map((l) => l[0])).toEqual(
      [1, 2, 3, 4].map((n) => `${n === 1 ? "1er" : `${n}e`} trimestre 2025`),
    );
  });
  it("« ventes par trimestre en 2025 » lit 2025", async () => {
    const b = await poser("ventes par trimestre en 2025");
    expect(b.texte).toBe(
      "Le meilleur : 4e trimestre 2025, 330,00 € HT. Le plus faible : 1er trimestre 2025, 60,00 € HT.",
    );
  });
});

describe("trésorerie, TVA et clients", () => {
  it.each(["prévision de trésorerie à 3 mois", "trésorerie sur 30 jours", "quand est-ce que je passe dans le rouge"])(
    "%s : la banque",
    async (q) => {
      const r = await repondre(T.ctx, q, vue, null, NOW);
      expect(r.blocs.map((b) => b.sujet)).toEqual(["tresorerie"]);
    },
  );
  it("le crédit de TVA n'est pas un emprunt", async () => {
    expect((await poser("quel est mon crédit de TVA")).sujet).toBe("tva");
    expect((await poser("quel est mon crédit")).titre).toBe("Emprunts");
  });
  it("« combien me doit-on » parle des clients", async () => {
    expect((await poser("combien me doit-on")).titre).toBe("Factures de vos clients");
  });
});
