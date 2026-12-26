/** Audit 360°, chantier 08, tour 59 : avoirs, transferts, charges et publications dans la recherche. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { effectivePermissions, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { globalSearch } from "@/lib/services/core/search";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = "2026-12-24";
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant, B: Tenant;
let est: string, est2: string;

const find = async (ctx: AccessContext, q: string, key: string) =>
  (await globalSearch(ctx, q, TODAY)).groups.find((g) => g.key === key)?.items ?? [];
/** Un membre du même compte, avec tous les droits sauf ceux-ci. */
const without = (ctx: AccessContext, ...off: Permission[]): AccessContext => ({
  ...ctx,
  role: "director",
  permissions: new Set([...effectivePermissions("owner")].filter((p) => !off.includes(p))),
});

async function fill(t: Tenant, from: string, to: string, tag: string) {
  const org = { organizationId: t.ctx.organizationId };
  const at = { ...org, establishmentId: from };
  const createdBy = t.ctx.userId;
  const [s] = await db
    .insert(schema.suppliers)
    .values({ ...org, name: `Marée ${tag}`, createdBy })
    .returning({ id: schema.suppliers.id });
  const credit = { ...at, supplierId: s!.id, createdBy };
  await db.insert(schema.creditRequests).values([
    { ...credit, number: "DA-2026-0007", status: "accepted", requestDate: "2026-12-20", totalHt: "12.00" },
    { ...credit, number: "DA-2026-0003", status: "sent", requestDate: "2026-12-02", totalHt: "48.50" },
  ]);
  await db.insert(schema.stockTransfers).values({
    ...org,
    fromEstablishmentId: from,
    toEstablishmentId: to,
    number: "TR-2026-0004",
    transferDate: "2026-12-10",
    comment: `Dépannage ${tag}`,
    totalValue: "90.00",
    createdBy,
  });
  const charge = {
    ...at,
    supplier: `Bailleur ${tag}`,
    amountHt: "2500.00",
    vatRate: "0.2000",
    vatAmount: "500.00",
    amountTtc: "3000.00",
    dataStatus: "real_unvalidated" as const,
    createdBy,
  };
  await db.insert(schema.expenseEntries).values([
    ...["09", "10", "11"].map((m) => ({
      ...charge,
      category: "rent",
      label: "Loyer du local",
      periodStart: `2026-${m}-01`,
      periodEnd: `2026-${m}-30`,
    })),
    {
      ...charge,
      category: "telecom_software",
      label: "Alarme",
      supplier: null,
      periodStart: "2026-02-01",
      periodEnd: "2026-02-28",
      recurrence: "monthly",
    },
    {
      ...charge,
      category: "rent",
      label: "Loyer supprimé",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      deletedAt: new Date(),
    },
    {
      ...charge,
      category: "payroll",
      label: `Salaire de ${tag}`,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      createdBy,
    },
  ]);
  await db.insert(schema.marketingCampaigns).values({
    ...at,
    title: `Carte d'hiver ${tag}`,
    segment: "tous",
    subject: "Notre carte arrive",
    body: "Pot-au-feu",
  });
  await db.insert(schema.socialPosts).values({
    ...at,
    source: "manuel",
    networks: ["instagram"],
    caption: `Bûche maison ${tag}\nRéservez vite`,
    scheduledAt: new Date("2026-12-23T23:30:00Z"),
    status: "planifie",
    publicToken: `jeton-${tag}`,
  });
  const google = { ...at, source: "manuel", generator: "humain" };
  await db.insert(schema.googlePosts).values([
    {
      ...google,
      summary: `Bûche glacée ${tag}`,
      publicToken: `g1-${tag}`,
      scheduledFor: new Date("2026-12-26T09:00:00Z"),
      status: "expire",
    },
    {
      ...google,
      summary: `Bûche roulée ${tag}`,
      publicToken: `g2-${tag}`,
      scheduledFor: new Date("2026-12-01T09:00:00Z"),
      status: "publie",
    },
  ]);
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Recherche");
  B = await makeTenant("Voisin");
  const places = async (t: Tenant, names: [string, string]) => {
    const co = await createCompany(t.ctx, { legalName: `${names[0]} SAS` });
    const first = await createEstablishment(t.ctx, { companyId: co.id, name: names[0] });
    const second = await createEstablishment(t.ctx, { companyId: co.id, name: names[1] });
    return [first.id, second.id] as const;
  };
  [est, est2] = await places(A, ["Le Phare", "L'Annexe"]);
  const [b1, b2] = await places(B, ["Ailleurs", "Plus loin"]);
  await fill(A, est, est2, "Zinnia");
  await fill(B, b1, b2, "Secret");
});
afterAll(async () => {
  await pool.end();
});

describe("recherche : gestion (tour 59)", () => {
  it("demande d'avoir : par numéro, même sans tirets, montant ou fournisseur, celle en attente d'abord", async () => {
    for (const q of ["DA-2026-0003", "da 2026 0003", "48,50"]) {
      const items = await find(A.ctx, q, "avoirs");
      expect(
        items.map((x) => x.title),
        q,
      ).toEqual(["Demande d'avoir DA-2026-0003"]);
      expect(items[0]!.href).toBe(`/achats/avoirs/${items[0]!.id}?e=${est}`);
      expect(items[0]!.detail).toMatch(/^Marée Zinnia · envoyée · 02\/12\/2026 · 48,50\s€ HT · Le Phare$/);
    }
    const both = (await globalSearch(A.ctx, "avoir marée", TODAY)).groups;
    expect(both[0]!.key).toBe("avoirs");
    expect(both[0]!.items.map((x) => x.title.slice(-4))).toEqual(["0003", "0007"]);
  });

  it("transfert de stock : visible depuis l'un ou l'autre des restaurants", async () => {
    const [x, ...rest] = await find(A.ctx, "TR-2026-0004", "transferts");
    expect(rest).toEqual([]);
    expect(x!.detail).toMatch(/^Le Phare vers L'Annexe · 10\/12\/2026 · 90,00\s€ HT$/);
    const only = (id: string): AccessContext => ({ ...without(A.ctx), establishmentIds: [id] });
    expect(await find(only(est2), "TR-2026-0004", "transferts")).toHaveLength(1);
    expect(await find(only(est2), "DA-2026-0003", "avoirs")).toEqual([]);
  });

  it("charge : une seule ligne pour un loyer noté chaque mois, ouverte sur sa période", async () => {
    const [x, ...rest] = await find(A.ctx, "loyer", "charges");
    expect(rest).toEqual([]);
    expect(x!.detail).toMatch(/^Bailleur Zinnia · 2\s500,00\s€ HT · du 01\/11\/2026 au 30\/11\/2026 · Le Phare$/u);
    expect(x!.href).toBe(`/finance/charges?from=2026-11-01&to=2026-11-30&e=${est}`);
    const [alarm] = await find(A.ctx, "alarme", "charges");
    expect(alarm!.detail).toContain("mensuelle depuis le 01/02/2026");
    expect(alarm!.href).toBe(`/finance/charges?e=${est}`);
  });

  it("charges et salaires : seulement à qui lit la finance, pas au chef qui peut en noter une", async () => {
    expect((await find(A.ctx, "salaire de zinnia", "charges")).map((x) => x.title)).toEqual(["Salaire de Zinnia"]);
    const chef = without(A.ctx, "finance.view");
    for (const q of ["salaire de zinnia", "loyer", "2500,00"]) expect(await find(chef, q, "charges"), q).toEqual([]);
  });

  it("newsletters et publications : les récentes d'abord, une actualité expirée en dernier", async () => {
    const items = await find(A.ctx, "bûche", "communications");
    expect(items.map((x) => x.title)).toEqual(["Bûche maison Zinnia", "Bûche roulée Zinnia", "Bûche glacée Zinnia"]);
    // 23 h 30 UTC : déjà le 24 à Paris.
    expect(items[0]!.detail).toBe("Instagram · planifiée · 24/12/2026 · Le Phare");
    expect((await find(A.ctx, "newsletter carte d'hiver", "communications"))[0]).toMatchObject({
      title: "Carte d'hiver Zinnia",
      detail: "Newsletter · brouillon · Le Phare",
    });
    const reviews = await find(without(A.ctx, "marketing.view"), "bûche", "communications");
    expect(reviews.map((x) => x.title)).toEqual(["Bûche roulée Zinnia", "Bûche glacée Zinnia"]);
  });

  it("sans le droit de la page, ou dans un autre compte : rien", async () => {
    const none = without(A.ctx, "purchases.view", "stock.view", "expenses.view", "marketing.view", "reviews.view");
    for (const [q, key] of [
      ["DA-2026-0003", "avoirs"],
      ["TR-2026-0004", "transferts"],
      ["loyer", "charges"],
      ["bûche", "communications"],
    ] as const)
      expect(await find(none, q, key), key).toEqual([]);
    for (const key of ["avoirs", "transferts", "charges", "communications"])
      expect(await find(A.ctx, "secret", key), key).toEqual([]);
  });
});
