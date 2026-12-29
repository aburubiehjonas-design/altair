/** IA.LTAIR : tour 183, les imprévus du patron. */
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
  T = await makeTenant("ialtair-183");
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
        fileSha256: `tour183-${n}`,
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

describe("IA.LTAIR, tour 183", () => {
  it.each(["et la chambre froide ?", "et mes frigos ?", "et le congélateur ?"])(
    "ne rassure pas avec un ancien relevé pendant une coupure de courant : %s",
    async (suite) => {
      expect((await poser("On a coupé l'électricité dans la rue", suite))[0]!.titre).toBe(
        "Coupure de courant et produits froids",
      );
    },
  );
  it.each([
    [
      "Mon chef est en arrêt depuis lundi, je dois faire quoi ?",
      "je le paie combien ?",
      "Payer un salarié en arrêt maladie",
    ],
    [
      "J'ai reçu une facture que je n'ai jamais commandée",
      "je dois la payer ?",
      "Une facture que vous ne reconnaissez pas",
    ],
    ["J'ai oublié de déclarer une embauche", "je risque quoi ?", "Les peines pour travail dissimulé"],
    ["Mes ventes baissent depuis trois semaines", "je commence par quoi ?", "Vendre plus"],
    [
      "Je n'ai pas encore fait les plannings de la semaine prochaine",
      "c'est trop tard ?",
      "Prévenir l'équipe de ses horaires",
    ],
    ["Deux salariés veulent les mêmes vacances", "je choisis comment ?", "Qui part en congés en premier"],
    ["Un salarié n'est pas venu", "je peux lui facturer ?", "Retirer de l'argent sur un salaire"],
    ["Un salarié est absent", "je peux retirer sa journée ?", "Retirer de l'argent sur un salaire"],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect((await poser(avant, suite))[0]!.titre).toBe(titre);
  });
  it.each([
    ["J'ai oublié de déclarer une embauche", "Un salarié sans contrat ou non déclaré"],
    ["La banque refuse mon prêt", "Un prêt refusé par la banque"],
    ["Qui est prioritaire pour les congés ?", "Qui part en congés en premier"],
    ["Comment faire remonter mes ventes ?", "Vendre plus"],
    ["Le client a bu un verre de liquide", "Un produit chimique avalé, respiré ou reçu"],
    ["Combien de liquide hier ?", "Moyens de paiement"],
  ])("%s", async (q, titre) => {
    expect((await poser(q))[0]!.titre).toBe(titre);
  });
});
