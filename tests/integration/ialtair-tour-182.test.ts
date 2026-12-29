/** IA.LTAIR : tour 182, les décisions de fin d'année. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let T: Awaited<ReturnType<typeof makeTenant>>;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-182");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  const est = (await createEstablishment(T.ctx, { companyId, name: "Café Rive" })).id;
  const autre = (await createEstablishment(T.ctx, { companyId, name: "Brasserie Quai" })).id;
  for (const [n, [site, jours]] of (
    [
      [est, { "2026-12-23": "200.00", "2025-12-31": "640.00" }],
      [autre, { "2026-12-20": "900.00", "2026-12-23": "700.00", "2026-11-20": "1500.00" }],
    ] as [string, Record<string, string>][]
  ).entries()) {
    const [lot] = await db
      .insert(schema.salesImportBatches)
      .values({
        organizationId: T.ctx.organizationId,
        establishmentId: site,
        source: "csv",
        fileName: "caisse.csv",
        fileSha256: `tour182-${n}`,
        rowCount: 1,
        totalHt: "0",
        totalTtc: "0",
        periodFrom: "2026-11-01",
        periodTo: "2026-12-23",
        status: "completed",
        importedBy: T.ctx.userId,
      })
      .returning();
    await db.insert(schema.salesEntries).values(
      Object.entries(jours).map(([businessDate, amount]) => ({
        organizationId: T.ctx.organizationId,
        establishmentId: site,
        batchId: lot!.id,
        businessDate,
        ticketRef: `T${businessDate}`,
        formatVersion: 2,
        product: "Plat du jour",
        category: "Cuisine",
        quantity: "10",
        amountHt: amount,
        vatRate: "0.1000",
        vatAmount: "0.00",
        amountTtc: amount,
        covers: 50,
        rowHash: `abreges-${businessDate}`,
      })),
    );
  }
});
afterAll(() => pool.end());

describe("IA.LTAIR, tour 182", () => {
  it("garde la date nommée quand on demande l'an dernier", async () => {
    const [b] = await poser(
      "Est-ce que ça vaut le coup d'ouvrir le 31 décembre ?",
      "j'ai fait combien l'an dernier ce jour-là ?",
    );
    expect(plat(b!.texte)).toContain("640,00 € HT");
    expect(b!.portee).toContain("31 décembre 2025");
  });
  it.each([
    ["Le 1er janvier je dois payer double ?", "même si le resto est fermé ?", "Fermer un jour férié et payer l'équipe"],
    ["Combien me rapporte un client en moyenne ?", "et si j'en ai 10 de plus par jour ?", "Simulation"],
    ["Je gagne assez pour embaucher un manager ?", "à 2500 euros brut", "Ventes pour financer 2 500,00 €"],
    ["Je veux embaucher un cuisinier", "à 2 500 € brut par mois", "Ventes pour financer 2 500,00 €"],
    [
      "Je dois faire combien d'ici la fin du mois pour battre novembre ?",
      "c'est faisable ?",
      "Prévision du chiffre d'affaires",
    ],
    ["Je fais l'inventaire quand ?", "pourquoi c'est important ?", "À quoi sert un inventaire"],
    ["Combien je dépense en viande par mois ?", "ça fait combien par an ?", "Achats « viande »"],
    [
      "Si je prends un extra samedi à 12 euros de l'heure pendant 6 heures ça me coûte combien ?",
      "il doit faire combien de ventes pour être rentable ?",
      "Ventes pour financer 79,20 €",
    ],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect(plat((await poser(avant, suite))[0]!.titre)).toBe(titre);
  });
  it.each([
    ["Combien il me reste quand tout est payé ?", "Résultat estimé"],
    ["Quel jour de décembre j'ai le mieux vendu ?", "Meilleures journées"],
    ["Le comptable me demande quoi en fin d'année ?", "Ce que demande un comptable"],
    ["Si je prends un extra samedi à 12 euros de l'heure pendant 6 heures ça me coûte combien ?", "Coût d'un extra"],
  ])("%s", async (q, titre) => {
    expect((await poser(q))[0]!.titre).toBe(titre);
  });
  it("ne donne qu'une réponse sur le loyer comparé aux ventes", async () => {
    expect((await poser("Mon loyer est trop cher par rapport à mon chiffre ?")).map((b) => b.titre)).toEqual([
      "Charges",
    ]);
  });
});
