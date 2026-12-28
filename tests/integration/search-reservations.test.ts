/**
 * Audit 360°, chantier 08, tour 131 : un résultat de recherche ouvre toujours une page qui existe. Les réservations menaient
 * à un module retiré du code, et la page Recherche les cachait sans un mot. Données fictives.
 */
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { effectivePermissions, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { pathRemoved } from "@/lib/modules/removed";
import { PACK_CODES, viewFor } from "@/lib/modules/packs";
import { openSearchGroups } from "@/lib/search/visible";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { globalSearch } from "@/lib/services/core/search";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = "2026-12-28";
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant, B: Tenant;
let est: string, est2: string, client: string;

/** Ce que la page Recherche montre vraiment : les liens vers une page masquée ou retirée sont ôtés. */
const shown = async (ctx: AccessContext, q: string, key: string) =>
  openSearchGroups((await globalSearch(ctx, q, TODAY)).groups, viewFor([...PACK_CODES]), false).find(
    (g) => g.key === key,
  )?.items ?? [];
const without = (...off: Permission[]): AccessContext => ({
  ...A.ctx,
  role: "director",
  permissions: new Set([...effectivePermissions("owner")].filter((p) => !off.includes(p))),
});

beforeAll(async () => {
  await resetTestDatabase();
  [A, B] = [await makeTenant("Résa A"), await makeTenant("Résa B")];
  const co = await createCompany(A.ctx, { legalName: "Les Vagues Fictives SARL" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Phare" })).id;
  const autre = await createCompany(A.ctx, { legalName: "Dunes Fictives SARL" });
  est2 = (await createEstablishment(A.ctx, { companyId: autre.id, name: "La Jetée" })).id;
  const other = await createCompany(B.ctx, { legalName: "Autre SAS" });
  const estB = (await createEstablishment(B.ctx, { companyId: other.id, name: "Ailleurs" })).id;
  const [c] = await db
    .insert(schema.customers)
    .values({ organizationId: A.ctx.organizationId, lastName: "Quillfeu" })
    .returning({ id: schema.customers.id });
  client = c!.id;
  const row = (t: Tenant, e: string, name: string, day: string, status: string, customerId: string | null = null) => ({
    organizationId: t.ctx.organizationId,
    establishmentId: e,
    name,
    day,
    time: "20:00",
    startsAt: new Date(`${day}T19:00:00Z`),
    endsAt: new Date(`${day}T21:00:00Z`),
    covers: 4,
    status,
    customerId,
    phone: "0600000001",
    createdBy: t.ctx.userId,
  });
  await db
    .insert(schema.reservations)
    .values([
      row(A, est, "Zéphirin Avenir", "2027-01-05", "en_attente"),
      row(A, est, "Zéphirin Annulé", "2027-01-06", "annulee"),
      row(A, est, "Zéphirin Récent", "2026-12-26", "confirmee"),
      row(A, est, "Zéphirin Ancien", "2026-11-05", "terminee"),
      row(A, est, "Quillfeu", "2026-11-06", "no_show", client),
      row(B, estB, "Zéphirin Secret", "2027-01-05", "confirmee"),
    ]);
});
afterAll(async () => {
  await pool.end();
});

describe("C08-283 : les réservations se retrouvent, dans une page ouverte", () => {
  it("à venir ou à noter : la liste filtrée sur ce client, avec son état", async () => {
    const items = await shown(A.ctx, "zéphirin", "reservations");
    expect(items.map((x) => [x.title, x.detail])).toEqual([
      ["Zéphirin Avenir", "05/01/2027 à 20:00 · 4 couverts · à confirmer · Le Phare"],
      ["Zéphirin Annulé", "06/01/2027 à 20:00 · 4 couverts · annulée · Le Phare"],
      ["Zéphirin Récent", "26/12/2026 à 20:00 · 4 couverts · Le Phare"],
    ]);
    expect(items[0]!.href).toBe(
      `/reservations-google?${new URLSearchParams({ e: est, q: "Zéphirin Avenir" })}#reservations`,
    );
    // Le client rappelle : son numéro suffit.
    expect((await shown(A.ctx, "06 00 00 00 01", "reservations")).length).toBe(4);
  });

  it("passée : la fiche du client, seulement à qui peut l'ouvrir", async () => {
    expect(await shown(A.ctx, "quillfeu", "reservations")).toMatchObject([
      { detail: "06/11/2026 à 20:00 · 4 couverts · non venue · Le Phare", href: `/clients/${client}?e=${est}` },
    ]);
    expect(await shown(without("customers.view"), "quillfeu", "reservations")).toEqual([]);
    // Sans le droit de noter les venues, la liste ne montre pas les réservations passées.
    const lecture = await shown(without("reservations.manage"), "zéphirin", "reservations");
    expect(lecture.map((x) => x.title)).toEqual(["Zéphirin Avenir", "Zéphirin Annulé"]);
  });

  it("sans le droit, ou dans un autre restaurant : rien", async () => {
    expect(await shown(without("reservations.view"), "zéphirin", "reservations")).toEqual([]);
    expect(await shown({ ...without(), establishmentIds: [est2] }, "zéphirin", "reservations")).toEqual([]);
    expect(JSON.stringify(await shown(A.ctx, "zéphirin secret", "reservations"))).not.toContain("Secret");
  });

  it("aucune famille de résultats ne mène à un module retiré", () => {
    const dir = "src/lib/services/core/";
    const links = readdirSync(dir)
      .filter((f) => /^search.*\.ts$/.test(f))
      .flatMap((f) => [...readFileSync(dir + f, "utf8").matchAll(/["`](\/[a-z][^"`]*)["`]/g)].map((m) => m[1]!))
      .map((l) => l.replace(/\$\{[^}]*\}?/g, "x").split(/[?#]/)[0]!);
    expect(links.length).toBeGreaterThan(30);
    expect(links.filter(pathRemoved)).toEqual([]);
  });
});

describe("C08-284 et C08-285 : catégories de plats et raison sociale", () => {
  it("une catégorie qui a des fiches ouvre la carte sur elle ; une catégorie vide ne sort pas", async () => {
    const o = { organizationId: A.ctx.organizationId };
    const [cat] = await db
      .insert(schema.recipeCategories)
      .values([
        { ...o, name: "Bouchées marines", icon: "poisson", sortOrder: 1 },
        { ...o, name: "Bouchées vides", icon: "poisson", sortOrder: 2 },
      ])
      .returning({ id: schema.recipeCategories.id });
    await db.insert(schema.recipes).values({
      ...o,
      name: "Accras fictifs",
      course: "entree",
      categoryId: cat!.id,
      portions: "4",
      createdBy: A.ctx.userId,
    });
    expect(await shown(A.ctx, "bouchées", "categories")).toEqual([
      { id: cat!.id, title: "Bouchées marines", detail: "1 fiche technique", href: `/menus?categorie=${cat!.id}` },
    ]);
    expect(await shown(without("recipes.view"), "bouchées", "categories")).toEqual([]);
    expect(await shown(B.ctx, "bouchées", "categories")).toEqual([]);
  });

  it("la raison sociale entière trouve ses restaurants ; « SARL » seul n'en donne aucun", async () => {
    expect((await shown(A.ctx, "les vagues fictives sarl", "restaurants")).map((x) => x.title)).toEqual(["Le Phare"]);
    expect(await shown(A.ctx, "sarl", "restaurants")).toEqual([]);
  });
});
