/** IA.LTAIR, tour 168 : les dates limites du stock suivent les jours demandés (C01-618). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let t: Awaited<ReturnType<typeof makeTenant>>;
const dlc = async (q: string) =>
  (await repondre(t.ctx, q, vue, null, new Date("2026-12-30T11:00:00Z"))).blocs.find(
    (b) => b.titre === "Dates limites",
  )!;

beforeAll(async () => {
  await resetTestDatabase();
  t = await makeTenant("DLC168");
  const companyId = (await createCompany(t.ctx, { legalName: "DLC168 SAS" })).id;
  const establishmentId = (await createEstablishment(t.ctx, { companyId, name: "Essai" })).id;
  for (const [name, expiresOn] of [
    ["Crème passée", "2026-12-28"],
    ["Lardons", "2026-12-31"],
    ["Beurre", "2027-01-09"],
    ["Farine", "2027-02-20"],
  ] as const) {
    const [item] = await db
      .insert(schema.purchaseItems)
      .values({ organizationId: t.org.id, name, unit: "kg", category: "alimentaire" })
      .returning({ id: schema.purchaseItems.id });
    await db.insert(schema.stockExpiryLots).values({
      organizationId: t.org.id,
      establishmentId,
      itemId: item!.id,
      kind: "dlc",
      expiresOn,
      receivedOn: "2026-12-20",
      quantity: "5",
      createdBy: t.userId,
    });
  }
}, 60_000);
afterAll(() => pool.end());

it.each([
  ["Quels produits périment demain ?", ["Crème passée", "Lardons"]],
  ["Quels produits périment en janvier ?", ["Crème passée", "Beurre"]],
  ["Les lots à consommer la semaine prochaine", ["Crème passée", "Beurre"]],
  ["Quels produits périment avant le 5 janvier ?", ["Crème passée", "Lardons"]],
])("%s", async (q, noms) => {
  const b = await dlc(q);
  expect(b.tableau!.lignes.map((l) => l[0])).toEqual(noms);
  expect(b.texte).toContain("1 produit est déjà périmé.");
});

it.each([
  ["Et en janvier ?", ["Crème passée", "Beurre"]],
  ["Et avant le 5 janvier ?", ["Crème passée", "Lardons"]],
  ["Et samedi 9 janvier ?", ["Crème passée", "Beurre"]],
  ["Et le mois prochain ?", ["Crème passée", "Beurre"]],
  ["Et jeudi ?", ["Crème passée", "Lardons"]],
])("après « Quels produits périment demain ? » : %s", async (q, noms) => {
  const now = new Date("2026-12-30T11:00:00Z");
  const avant = (await repondre(t.ctx, "Quels produits périment demain ?", vue, null, now)).contexte;
  const b = (await repondre(t.ctx, q, vue, avant, now)).blocs.find((x) => x.titre === "Dates limites");
  expect(b?.tableau?.lignes.map((l) => l[0])).toEqual(noms);
});

it("un lot à utiliser aujourd'hui est rappelé avant ceux de la semaine prochaine", async () => {
  const now = new Date("2026-12-31T11:00:00Z");
  const b = (await repondre(t.ctx, "Quels produits périment la semaine prochaine ?", vue, null, now)).blocs.find(
    (x) => x.titre === "Dates limites",
  )!;
  expect(b.texte).toContain("1 produit à utiliser aujourd'hui au plus tard.");
  expect(b.tableau!.lignes.map((l) => l[0])).toEqual(["Crème passée", "Lardons", "Beurre"]);
});
