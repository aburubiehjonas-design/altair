/** Finance, tour 198 : « Je vais atteindre mon objectif ? » pour un restaurant fermé deux jours par semaine (C19-513). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = "2026-12-16";
let A: Awaited<ReturnType<typeof makeTenant>>;
let est = "";

/** Objectif de décembre, puis la question posée le 16 au matin ; 11 jours d'ouverture à 100 € HT sont passés. */
async function demander(objectif: string, question = "Je vais atteindre mon objectif ?") {
  await db.delete(schema.monthlyBudgets);
  await db.insert(schema.monthlyBudgets).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    month: "2026-12-01",
    revenueHt: objectif,
  });
  const vue = {
    view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
    isDemo: false,
    guides: async () => HELP_GUIDES,
  };
  return (await repondre(A.ctx, question, vue, null, new Date(`${TODAY}T10:00:00Z`))).blocs[0]!;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour198");
  const co = await createCompany(A.ctx, { legalName: "Tour 198 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fermé dimanche et lundi" })).id;
  const lines = ["date;reference;categorie;montant_ttc;taux_tva;couverts"];
  for (let d = "2026-09-01"; d < TODAY; d = addDays(d, 1))
    if (new Date(`${d}T12:00:00Z`).getUTCDay() > 1) lines.push(`${d};${d};Cuisine;110,00;10;4`);
  const r = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes.csv",
    content: lines.join("\n"),
    today: TODAY,
  });
  expect(r.ok).toBe(true);
});
afterAll(() => pool.end());

it("en avance sur ses jours d'ouverture : oui, et le détail dit la même chose", async () => {
  const b = await demander("2200");
  expect(b.texte).toMatch(/^Oui, si vos ventes gardent ce rythme\. 1\s?100,00\s€ HT réalisés/);
  expect(b.points?.[0]).toContain("en avance ou dans les temps");
});

it("en retard : non, et le détail dit la même chose", async () => {
  const b = await demander("3000");
  expect(b.texte).toMatch(/^Non, pas à ce rythme\. /);
  expect(b.points?.[0]).toContain("en retard");
});

it("objectif déjà dépassé : il le dit au lieu de ne pas répondre", async () => {
  expect((await demander("1000")).texte).toMatch(/^Oui, il est déjà atteint\. /);
});

it("la simple lecture de l'objectif reste sans verdict", async () => {
  expect((await demander("2200", "Quel est mon objectif du mois ?")).texte).toMatch(/^1\s?100,00\s€ HT réalisés/);
});
