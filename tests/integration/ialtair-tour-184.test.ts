/** IA.LTAIR : tour 184, les plats et la carte. */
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
  T = await makeTenant("ialtair-184");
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
        fileSha256: `tour184-${n}`,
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

describe("IA.LTAIR, tour 184", () => {
  it.each([
    [
      "Mon entrecôte coûte 9 euros et je la vends 24, c'est bien ?",
      "je devrais la vendre combien ?",
      "Prix de vente au repère",
    ],
    ["Ma carte est trop longue ?", "combien de plats il faut ?", "La longueur de la carte"],
    ["Je veux faire une formule midi à 16 euros", "je mets quoi dedans ?", "Composer une formule du midi"],
    ["Combien coûte un café ?", "et si je l'offre ?", "Offrir un café à un client"],
    ["Je peux écrire fait maison ?", "même si la pâte est achetée ?", "La mention « fait maison »"],
    ["Quels plats n'ont pas de fiche ?", "comment je les ajoute ?", "Créer une fiche technique"],
    ["Combien me coûte mon burger ?", "je gagne combien dessus ?", "Marge : burger"],
    ["Coefficient multiplicateur c'est quoi ?", "le mien est à combien ?", "Coût matière"],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect((await poser(avant, suite))[0]!.titre).toBe(titre);
  });
  it("retire les pertes du poids avant de compter les portions", async () => {
    const q = "Combien de portions dans 5 kilos de viande si je sers 180 grammes ?";
    expect((await poser(q))[0]!.texte).toContain("27 portions");
    expect((await poser(q, "et avec 15 % de perte ?"))[0]!.texte).toContain("23 portions");
  });
  it("lit « ont été vendus » comme un verbe, et non comme la saison", async () => {
    const [b] = await poser("Combien de plats ont été vendus hier ?", "le plus vendu ?");
    expect(b!.portee).toContain("23 décembre 2026");
    const [c] = await poser("CA de cet été", "et le ticket moyen ?");
    expect(plat(c!.portee!)).toContain("21 juin");
  });
  it.each([
    ["Combien je dois commander de poulet pour 80 couverts ?", "Quantité pour un nombre de couverts"],
    ["Je dois écrire quoi sur ma carte ?", "Ce que doit dire votre carte"],
    ["Mentions obligatoires sur la carte", "Ce que doit dire votre carte"],
    ["C'est quoi le fait maison ?", "La mention « fait maison »"],
  ])("%s", async (q, titre) => {
    expect((await poser(q)).map((b) => b.titre)).toEqual([titre]);
  });
  it("ne donne que le prix du produit, sans les ventes du mois", async () => {
    expect(await poser("Le prix du beurre a augmenté, ça change quoi pour mes plats ?")).toHaveLength(1);
  });
});
