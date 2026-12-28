/**
 * Audit 360°, chantier 08, tour 134 : un numéro lu sur un papier, une plaque ou un téléphone, et les prestataires suivis dans
 * HACCP, se trouvent dans la recherche. Données fictives.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { effectivePermissions, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { globalSearch } from "@/lib/services/core/search";
import { makeTenant, resetTestDatabase } from "./helpers";

type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant, B: Tenant;
let est: string, est2: string;
const ids: Record<string, string> = {};

const find = async (ctx: AccessContext, q: string, key: string) =>
  (await globalSearch(ctx, q, "2026-12-28")).groups.find((g) => g.key === key)?.items ?? [];
const without = (...off: Permission[]): AccessContext => ({
  ...A.ctx,
  role: "director",
  permissions: new Set([...effectivePermissions("owner")].filter((p) => !off.includes(p))),
});

async function fill(t: Tenant, establishmentId: string, tag: string) {
  const at = { organizationId: t.ctx.organizationId, establishmentId };
  const by = { ...at, createdBy: t.ctx.userId };
  await db.insert(schema.leads).values({
    ...by,
    title: `Anniversaire ${tag}`,
    contactName: `Contact ${tag}`,
    email: `${tag.toLowerCase()}@exemple.test`,
    phone: "0611223344",
    stage: "nouveau",
  });
  const [e] = await db
    .insert(schema.equipment)
    .values({
      ...by,
      name: `Four ${tag}`,
      kind: "four",
      brand: "Marquefictive",
      model: "XT 900",
      serialNumber: "SN-48 213/B",
    })
    .returning({ id: schema.equipment.id });
  const [i] = await db
    .insert(schema.maintenanceIssues)
    .values({ ...at, equipmentId: e!.id, title: `Porte ${tag}`, severity: "mineur", reportedBy: t.ctx.userId })
    .returning({ id: schema.maintenanceIssues.id });
  await db.insert(schema.maintenanceQuotes).values({
    ...by,
    issueId: i!.id,
    repairer: `Dépannage ${tag}`,
    quoteRef: "DV-2026-0471",
    amountHt: "310.00",
    receivedOn: "2026-12-20",
  });
  const contrat = { ...by, providerName: `Antiparasite ${tag}`, contactPhone: "0155667788", startsOn: "2026-01-01" };
  await db.insert(schema.pestControlContracts).values(contrat);
  await db.insert(schema.labContracts).values({ ...contrat, providerName: `Microlab ${tag}`, contactPhone: null });
  const note = {
    ...at,
    kind: "plat",
    label: `Raviolis ${tag}`,
    title: "手工饺子",
    body: "欢迎光临",
    mediaIds: [crypto.randomUUID()],
    scheduledAt: new Date("2027-01-04T11:00:00Z"),
  };
  const [x] = await db
    .insert(schema.xiaohongshuPosts)
    .values([
      { ...note, status: "prete" },
      { ...note, label: `Vieux raviolis ${tag}`, status: "annulee" },
    ])
    .returning({ id: schema.xiaohongshuPosts.id });
  return { equipment: e!.id, issue: i!.id, xhs: x!.id };
}

beforeAll(async () => {
  await resetTestDatabase();
  [A, B] = [await makeTenant("Numéros A"), await makeTenant("Numéros B")];
  const co = await createCompany(A.ctx, { legalName: "Numéros SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Phare" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Jetée" })).id;
  const other = await createCompany(B.ctx, { legalName: "Autre SAS" });
  const estB = (await createEstablishment(B.ctx, { companyId: other.id, name: "Ailleurs" })).id;
  Object.assign(ids, await fill(A, est, "Zinnia"));
  await fill(B, estB, "Secret");
});
afterAll(async () => {
  await pool.end();
});

describe("C08-286 à C08-290 : numéros, prestataires et notes", () => {
  it("un client rappelle pour son groupe : son téléphone ou son e-mail", async () => {
    for (const q of ["06 11 22 33 44", "zinnia@exemple.test"])
      expect(
        (await find(A.ctx, q, "commercial")).map((x) => x.title),
        q,
      ).toEqual(["Anniversaire Zinnia"]);
  });

  it("un appareil par sa marque, son modèle ou son numéro de série, écrit autrement", async () => {
    for (const q of ["marquefictive", "four XT 900", "SN48213B", "sn-48213-b"]) {
      const [x, ...rest] = await find(A.ctx, q, "haccp");
      expect(rest, q).toEqual([]);
      expect(x, q).toMatchObject({
        title: "Four Zinnia",
        detail: "Four (mixte, à convection…) · Marquefictive XT 900 · n° de série SN-48 213/B · Le Phare",
      });
    }
  });

  it("cherché par son nom, l'appareil garde une ligne courte", async () => {
    expect((await find(A.ctx, "four zinnia", "haccp"))[0]!.detail).toBe("Four (mixte, à convection…) · Le Phare");
  });

  it("le réparateur appelle : son nom ou le numéro de son devis ouvre la panne, à qui voit les devis", async () => {
    for (const q of ["dépannage zinnia", "DV-2026-0471", "dv 2026 0471"])
      expect(
        (await find(A.ctx, q, "pannes")).map((x) => x.href),
        q,
      ).toEqual([`/maintenance/pannes/${ids.issue}?e=${est}`]);
    const equipe = without("maintenance.manage", "maintenance.approve", "compliance.view");
    expect(await find(equipe, "DV-2026-0471", "pannes")).toEqual([]);
    expect((await find(equipe, "porte zinnia", "pannes")).length).toBe(1);
  });

  it("l'entreprise contre les nuisibles et le laboratoire ouvrent leur page", async () => {
    expect(await find(A.ctx, "antiparasite", "suivi")).toMatchObject([
      { detail: "Contrat nuisibles · 01 55 66 77 88 · Le Phare", href: `/haccp/nuisibles?e=${est}` },
    ]);
    expect((await find(A.ctx, "01 55 66 77 88", "suivi")).map((x) => x.title)).toEqual(["Antiparasite Zinnia"]);
    expect((await find(A.ctx, "microlab", "suivi"))[0]!.href).toBe(`/haccp/laboratoire?e=${est}`);
  });

  it("une note Xiaohongshu : l'écran où elle se publie, ou la liste sans ce droit ; jamais une note annulée", async () => {
    const [x, ...rest] = await find(A.ctx, "raviolis", "communications");
    expect(rest).toEqual([]);
    expect(x).toMatchObject({
      title: "Raviolis Zinnia",
      detail: "Xiaohongshu · prête · 04/01/2027 · Le Phare",
      href: `/xiaohongshu/publier/${ids.xhs}?e=${est}`,
    });
    expect((await find(A.ctx, "手工", "communications")).length).toBe(1);
    expect((await find(without("marketing.manage"), "raviolis", "communications"))[0]!.href).toBe(
      `/xiaohongshu?e=${est}`,
    );
  });

  it("dans un autre restaurant, sans le droit ou dans un autre compte : rien", async () => {
    const ailleurs: AccessContext = { ...without(), establishmentIds: [est2] };
    const none = without("quotes.view", "haccp.view", "maintenance.view", "marketing.view", "reviews.view");
    for (const [q, key] of [
      ["06 11 22 33 44", "commercial"],
      ["SN48213B", "haccp"],
      ["DV-2026-0471", "pannes"],
      ["antiparasite", "suivi"],
      ["raviolis", "communications"],
    ] as const) {
      expect(await find(ailleurs, q, key), q).toEqual([]);
      expect(await find(none, q, key), q).toEqual([]);
      expect(JSON.stringify(await find(A.ctx, q, key)), q).not.toContain("Secret");
    }
  });
});
