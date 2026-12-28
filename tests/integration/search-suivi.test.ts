/** Audit 360°, chantier 08, tour 127 : ce que le restaurant nomme lui-même se trouve par son nom. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { effectivePermissions, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { globalSearch } from "@/lib/services/core/search";
import { makeTenant, resetTestDatabase } from "./helpers";

type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant, B: Tenant;
let est: string, est2: string;

const find = async (ctx: AccessContext, q: string, key: string) =>
  (await globalSearch(ctx, q, "2026-12-28")).groups.find((g) => g.key === key)?.items ?? [];
const without = (...off: Permission[]): AccessContext => ({
  ...A.ctx,
  role: "director",
  permissions: new Set([...effectivePermissions("owner")].filter((p) => !off.includes(p))),
});

async function fill(t: Tenant, establishmentId: string, tag: string) {
  const at = { organizationId: t.ctx.organizationId, establishmentId };
  const createdBy = t.ctx.userId;
  const [zone] = await db
    .insert(schema.cleaningZones)
    .values({ ...at, name: "Arrière-cuisine" })
    .returning({ id: schema.cleaningZones.id });
  const poste = { organizationId: at.organizationId, zoneId: zone!.id, frequency: "semaine" };
  await db.insert(schema.cleaningTasks).values([
    { ...poste, name: `Trancheuse ${tag}` },
    { ...poste, name: `Vieille trancheuse ${tag}`, archivedAt: new Date() },
  ]);
  await db
    .insert(schema.checklistTemplates)
    .values({ ...at, name: `Ouverture ${tag}`, items: ["Lumières"], createdBy });
  await db.insert(schema.haccpThermometers).values({ ...at, name: `Thermomètre ${tag}`, createdBy });
  await db
    .insert(schema.inventories)
    .values({ ...at, label: `Cave ${tag}`, countDate: "2026-12-20", status: "draft", createdBy });
  const [s] = await db
    .insert(schema.suppliers)
    .values({ organizationId: at.organizationId, name: `Primeur ${tag}`, createdBy })
    .returning({ id: schema.suppliers.id });
  await db
    .insert(schema.orderTemplates)
    .values({ ...at, supplierId: s!.id, name: `Légumes du mardi ${tag}`, active: false, createdBy });
}

beforeAll(async () => {
  await resetTestDatabase();
  [A, B] = [await makeTenant("Suivi A"), await makeTenant("Suivi B")];
  const co = await createCompany(A.ctx, { legalName: "Suivi SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Phare" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Jetée" })).id;
  const other = await createCompany(B.ctx, { legalName: "Autre SAS" });
  const estB = (await createEstablishment(B.ctx, { companyId: other.id, name: "Ailleurs" })).id;
  await fill(A, est, "Zinnia");
  await fill(B, estB, "Secret");
});
afterAll(async () => {
  await pool.end();
});

describe("C08-282 : nettoyage, listes, thermomètres, inventaires et commandes récurrentes par leur nom", () => {
  it("chaque nom ouvre sa page, dans son restaurant ; un poste retiré ne revient pas", async () => {
    const [poste, ...rest] = await find(A.ctx, "trancheuse", "suivi");
    expect(rest).toEqual([]);
    expect(poste).toMatchObject({
      title: "Trancheuse Zinnia",
      detail: "Nettoyage · Arrière-cuisine · chaque semaine · Le Phare",
    });
    expect(poste!.href).toBe(`/haccp/nettoyage/plan?poste=${poste!.id}&e=${est}`);
    expect((await find(A.ctx, "ouverture zinnia", "suivi"))[0]!.href).toMatch(/^\/haccp\/checklists\/[\w-]{36}/);
    expect((await find(A.ctx, "thermomètre zinnia", "suivi"))[0]!.href).toMatch(/^\/haccp\/thermometres/);
    expect((await find(A.ctx, "cave zinnia", "inventaires"))[0]).toMatchObject({
      title: "Cave Zinnia",
      detail: "20/12/2026 · à terminer · Le Phare",
    });
    expect((await find(A.ctx, "légumes mardi", "recurrentes"))[0]).toMatchObject({
      title: "Légumes du mardi Zinnia",
      detail: "Primeur Zinnia · en pause · Le Phare",
    });
  });

  it("sans le droit de modifier : la page de lecture, jamais une page refusée", async () => {
    const lecture = without("haccp.manage", "haccp.record", "purchases.manage");
    expect((await find(lecture, "trancheuse", "suivi"))[0]!.href).toMatch(/^\/haccp\/nettoyage\?/);
    expect((await find(lecture, "ouverture zinnia", "suivi"))[0]!.href).toMatch(/^\/haccp\/checklists\?/);
    expect((await find(lecture, "légumes mardi", "recurrentes"))[0]!.href).toMatch(
      /^\/achats\/commandes\/recurrentes\?/,
    );
  });

  it("sans le droit de voir, dans un autre restaurant ou un autre compte : rien", async () => {
    const none = without("haccp.view", "stock.view", "purchases.view");
    const ailleurs: AccessContext = { ...without(), establishmentIds: [est2] };
    for (const [q, key] of [
      ["trancheuse", "suivi"],
      ["ouverture", "suivi"],
      ["thermomètre", "suivi"],
      ["cave zinnia", "inventaires"],
      ["légumes mardi", "recurrentes"],
    ] as const) {
      expect(await find(none, q, key), q).toEqual([]);
      expect(await find(ailleurs, q, key), q).toEqual([]);
    }
    for (const key of ["suivi", "inventaires", "recurrentes"])
      expect(await find(A.ctx, "secret", key), key).toEqual([]);
  });
});
