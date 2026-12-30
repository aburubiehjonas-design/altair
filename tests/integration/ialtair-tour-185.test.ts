/** IA.LTAIR : tour 185, les longues conversations. */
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
  T = await makeTenant("ialtair-185");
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
        fileSha256: `tour185-${n}`,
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

describe("IA.LTAIR, tour 185", () => {
  it("garde le jour quand on passe des ventes à l'équipe, puis à son coût", async () => {
    const debut = ["On a fait combien hier ?", "on avait combien de personnel ?"];
    const [b] = await poser(...debut);
    expect([b!.sujet, b!.portee?.startsWith("mercredi 23 décembre 2026")]).toEqual(["equipe_jour", true]);
    const [c] = await poser(...debut, "ça a coûté combien ?");
    expect([c!.titre, c!.portee?.startsWith("mercredi 23 décembre 2026")]).toEqual(["Masse salariale", true]);
  });
  it("garde le lendemain dans toute la conversation sur l'équipe", async () => {
    for (const suite of ["qui peut venir en plus ?", "et pour la fermeture ?", "ils finissent à quelle heure ?"]) {
      const [b] = await poser("Qui travaille demain ?", "on est assez ?", suite);
      expect(b!.portee, suite).toContain("vendredi 25 décembre 2026");
    }
  });
  it("compare la même mesure à la semaine d'avant sur « on progresse ? »", async () => {
    const r = await poser("Combien de couverts cette semaine ?", "et la semaine dernière ?", "on progresse ?");
    expect(r.map((b) => b.sujet)).toEqual(["couverts"]);
  });
  it("prévoit ce mois, et non la semaine prochaine", async () => {
    const [b] = await poser("CA ce mois-ci", "on va finir à combien ?");
    expect(b!.portee).toContain("décembre 2026");
  });
  it.each([
    ["Qu'est-ce qui périme bientôt ?", "on en a combien ?", "Produits entamés et préparations"],
    ["Qu'est-ce qui périme bientôt ?", "je peux en faire un plat du jour ?", "Un produit bientôt périmé"],
    ["Qu'est-ce qui périme bientôt ?", "je le note où ?", "Déclarer une perte ou une casse"],
    ["Mon food cost est à combien ?", "je fais quoi ?", "Pistes de rentabilité"],
    ["Comment réduire mon coût matière ?", "ça me ferait gagner combien ?", "Coût matière : 1 point de moins"],
    ["J'ai des avis à répondre ?", "le plus mauvais dit quoi ?", "Avis clients"],
    ["J'ai assez sur le compte ?", "je peux payer plus tard ?", "Payer une facture en retard"],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect((await poser(avant, suite)).map((b) => b.titre)).toEqual([titre]);
  });
  it.each([
    ["Ma facture d'électricité", "et le frigo ?", "Coupure de courant et produits froids"],
    ["Mon frigo est en arrêt", "je paie combien ?", "Payer un salarié en arrêt maladie"],
  ])("ne confond pas : %s puis %s", async (avant, suite, titre) => {
    expect((await poser(avant, suite)).map((b) => b.titre)).not.toContain(titre);
  });
  it.each([
    ["Il n'y a plus de courant", "et les surgelés ?", "Coupure de courant et produits froids"],
    ["Mon serveur est malade depuis hier", "je le paie combien ?", "Payer un salarié en arrêt maladie"],
    ["Mon food cost est à combien ?", "comment le baisser ?", "Faire baisser le coût des marchandises"],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect((await poser(avant, suite))[0]!.titre).toBe(titre);
  });
  it("double le coût pour deux extras", async () => {
    const [b] = await poser("Un extra de 5h à 13 euros", "et deux extras ?");
    expect(plat(b!.texte)).toContain("143,00 € brut");
  });
});
