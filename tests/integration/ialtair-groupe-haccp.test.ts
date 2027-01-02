/** « Quel restaurant a le plus d'écarts ? » : les chiffres de la page « Vue de groupe » (tour 173, C01-642). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { haccpGroupBoard } from "@/lib/services/haccp/haccp-group";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
const NOW = new Date("2026-12-24T11:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, seul: Awaited<ReturnType<typeof makeTenant>>;
const dire = async (q: string, t = A) => (await repondre(t.ctx, q, vue, null, NOW)).blocs[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe");
  const co = await createCompany(A.ctx, { legalName: "Groupe SAS" });
  const nord = (await createEstablishment(A.ctx, { companyId: co.id, name: "Maison Nord" })).id;
  const sud = (await createEstablishment(A.ctx, { companyId: co.id, name: "Maison Sud" })).id;
  const ecart = (establishmentId: string, n: number, le: string, closedAt: Date | null = null) => ({
    organizationId: A.ctx.organizationId,
    establishmentId,
    source: "huile" as const,
    title: `Huile ${n}`,
    dedupKey: `huile:${n}`,
    detectedAt: new Date(le),
    closedAt,
    actionTaken: closedAt ? "Huile changée" : null,
    closedBy: closedAt ? A.userId : null,
  });
  await db
    .insert(schema.haccpCorrectiveActions)
    .values([
      ecart(nord, 1, "2026-12-23T09:00:00Z"),
      ecart(sud, 2, "2026-12-22T09:00:00Z"),
      ecart(sud, 3, "2026-12-23T09:00:00Z"),
      ecart(nord, 4, "2026-11-10T09:00:00Z", NOW),
      ecart(nord, 5, "2026-11-11T09:00:00Z", NOW),
    ]);
  seul = await makeTenant("Seul");
  const c2 = await createCompany(seul.ctx, { legalName: "Seul SAS" });
  await createEstablishment(seul.ctx, { companyId: c2.id, name: "Bistrot Seul" });
});
afterAll(async () => {
  await pool.end();
});

describe("IA.LTAIR compare l'hygiène des restaurants", () => {
  it("donne les mêmes nombres que la vue de groupe", async () => {
    const b = await dire("Quel restaurant a le plus d'écarts ?");
    expect(b.sujet).toBe("haccp");
    expect(b.texte).toContain("Maison Sud, avec 2 écarts encore ouverts");
    const page = await haccpGroupBoard(A.ctx, NOW);
    expect(b.tableau!.lignes.map((l) => [l[0], l[1]])).toEqual(page.map((x) => [x.name, String(x.openActions)]));
  });

  it("compte les écarts constatés le mois demandé, clos ou non", async () => {
    const b = await dire("Quel restaurant a eu le plus d'écarts le mois dernier ?");
    expect(b.texte).toContain("Maison Nord, avec 2 écarts notés");
    expect(b.tableau!.lignes).toEqual([
      ["Maison Nord", "2", "0"],
      ["Maison Sud", "0", "0"],
    ]);
  });

  it("lit l'adresse dite dans la phrase", async () => {
    expect((await dire("Les écarts ouverts de la Maison Nord")).texte).toContain("1 écart est encore ouvert");
  });

  it("ne compare rien avec un seul restaurant", async () => {
    expect((await dire("Quel restaurant a le plus d'écarts ?", seul)).titre).not.toBe(
      "Hygiène, restaurant par restaurant",
    );
  });
});
