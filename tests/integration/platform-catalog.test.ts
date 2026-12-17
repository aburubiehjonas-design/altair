import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError, PlatformActionError } from "@/lib/services/platform/platform";
import {
  createCatalogItem,
  deleteCatalogItem,
  importCatalog,
  listCatalog,
  platformPurchasingRole,
  setCatalogItemHidden,
  setCatalogManager,
  updateCatalogItem,
} from "@/lib/services/platform/platform-catalog";
import { formStamp, registerRestaurant } from "@/lib/services/account/signup";
import { setModulePacks } from "@/lib/services/account/module-packs";
import { createSupplier } from "@/lib/services/purchasing/purchases";
import { applyPriceList } from "@/lib/services/purchasing/price-import";
import { makeTenant, resetTestDatabase } from "./helpers";

let ADMIN: Awaited<ReturnType<typeof makeTenant>>;
let R1: Awaited<ReturnType<typeof makeTenant>>;
let BUYER: Awaited<ReturnType<typeof makeTenant>>;
const items = (orgId: string) =>
  db
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, orgId), isNull(schema.purchaseItems.archivedAt)));
const csv = (rows: string[][]) => ({
  name: "references.csv",
  bytes: new TextEncoder().encode(rows.map((r) => r.join(";")).join("\n")),
});
const HEAD = [
  "Référence fournisseur",
  "Prix HT",
  "Fournisseur",
  "Conditionnement",
  "Statut",
  "Produit associé",
  "Conditionnement commandé",
  "Unités par conditionnement",
  "Code article",
];

beforeAll(async () => {
  await resetTestDatabase();
  ADMIN = await makeTenant("Altair");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, ADMIN.userId));
  await db
    .update(schema.organizations)
    .set({ isTest: true, modulePacks: ["haccp"] })
    .where(eq(schema.organizations.id, ADMIN.org.id));
  R1 = await makeTenant("Bistrot");
  BUYER = await makeTenant("Acheteur");
  await db
    .update(schema.organizations)
    .set({ modulePacks: ["rh"] })
    .where(eq(schema.organizations.id, BUYER.org.id));
});
afterAll(async () => {
  await pool.end();
});

describe("base Achats commune (v0.226)", () => {
  it("réservée au super-administrateur et au responsable des achats qu'il désigne", async () => {
    await expect(listCatalog(R1.userId)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(createCatalogItem(R1.userId, { name: "Tomate", unit: "kg" })).rejects.toBeInstanceOf(
      PlatformAccessError,
    );
    await expect(setCatalogManager(R1.userId, "x@y.fr", true)).rejects.toBeInstanceOf(PlatformAccessError);
    const email = (
      await db.select({ e: schema.users.email }).from(schema.users).where(eq(schema.users.id, BUYER.userId))
    )[0]!.e;
    await setCatalogManager(ADMIN.userId, email, true);
    expect(await platformPurchasingRole(BUYER.userId)).toBe("purchasing");
    await expect(setCatalogManager(BUYER.userId, email, false)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(setCatalogManager(ADMIN.userId, "personne@nulle.part", true)).rejects.toBeInstanceOf(
      PlatformActionError,
    );
  });

  it("un ajout arrive chez chaque abonné Achats ; une modification seulement chez ceux qui n'ont pas changé le produit", async () => {
    const { item, restaurants } = await createCatalogItem(BUYER.userId, {
      name: "Tomate grappe",
      unit: "kg",
      family: "Fruits et légumes",
      packLabel: "Colis",
      packSize: "6",
    });
    expect(restaurants).toBe(1); // R1 seulement : ADMIN (HACCP) et BUYER (RH) ne sont pas abonnés Achats
    const [t] = await items(R1.org.id);
    expect([t!.name, t!.unit, t!.packSize, t!.platformItemId]).toEqual(["Tomate grappe", "kg", "6.0000", item.id]);
    expect(await items(ADMIN.org.id)).toHaveLength(0);
    await expect(createCatalogItem(ADMIN.userId, { name: "tomate grappe", unit: "kg" })).rejects.toBeInstanceOf(
      PlatformActionError,
    );
    const R2 = await makeTenant("Brasserie");
    await createCatalogItem(ADMIN.userId, { name: "Beurre doux", unit: "kg" });
    // R2 renomme son beurre : la base ne l'écrase plus.
    const beurre2 = (await items(R2.org.id)).find((i) => i.name === "Beurre doux")!;
    await db
      .update(schema.purchaseItems)
      .set({ name: "Beurre AOP maison" })
      .where(eq(schema.purchaseItems.id, beurre2.id));
    const beurre = (await listCatalog(ADMIN.userId)).items.find((i) => i.name === "Beurre doux")!;
    const up = await updateCatalogItem(ADMIN.userId, beurre.id, {
      name: "Beurre doux 82 %",
      unit: "kg",
      packLabel: "Carton",
      packSize: "10",
    });
    expect(up.restaurants).toBe(1);
    expect((await items(R1.org.id)).map((i) => i.name).sort()).toEqual(["Beurre doux 82 %", "Tomate grappe"]);
    expect((await items(R2.org.id)).map((i) => i.name)).toEqual(["Beurre AOP maison"]); // R2 créé après la tomate, hors inscription : pas de copie de départ
  });

  it("supprimer : retiré chez ceux qui ne l'ont jamais utilisé ; plus aucune copie à l'inscription ni à l'ajout d'Achats (v0.336)", async () => {
    const cat = (await listCatalog(ADMIN.userId)).items;
    const tomate = cat.find((i) => i.name === "Tomate grappe")!,
      beurre = cat.find((i) => i.name === "Beurre doux 82 %")!;
    await setCatalogItemHidden(ADMIN.userId, beurre.id, true);
    const ip = "198.51.100.77";
    const r = await registerRestaurant(
      {
        companyName: "SAS Nouveau",
        establishmentName: "Le Nouveau",
        city: "Paris",
        firstName: "Lou",
        lastName: "Martin",
        email: "nouveau-base@test.local",
        password: "MotDePasse-123",
        acceptTerms: true,
        modulePacks: ["achats"],
      },
      { ip, userAgent: "vitest" },
      { stamp: formStamp(Date.now() - 10_000, ip), honeypot: "" },
    );
    expect(r.ok && r.organizationId).toBeTruthy();
    const orgId = (r as { organizationId: string }).organizationId;
    // v0.336 (porteur : « aucune base, départ vide ») : un nouveau restaurant crée lui-même ses produits.
    expect(await items(orgId)).toEqual([]);
    // R1 a une offre fournisseur sur la tomate : la suppression la lui laisse.
    const sup = await createSupplier(R1.ctx, { name: "Primeur base" });
    const t1 = (await items(R1.org.id)).find((i) => i.name === "Tomate grappe")!;
    await applyPriceList(R1.ctx, sup.id, {
      fileName: "m.csv",
      effectiveDate: "2026-12-06",
      lines: [{ itemId: t1.id, priceHt: "2.5" }],
    });
    const del = await deleteCatalogItem(ADMIN.userId, tomate.id);
    expect(del.restaurants).toBe(0); // R1 l'utilise (offre) : gardé ; le nouveau restaurant n'avait rien reçu (v0.336)
    expect((await items(R1.org.id)).map((i) => i.name)).toContain("Tomate grappe");
    expect((await items(orgId)).map((i) => i.name)).toEqual([]);
    // Achats ajouté plus tard (v0.336) : rien n'arrive de la base.
    await setCatalogItemHidden(ADMIN.userId, beurre.id, false);
    await setModulePacks(BUYER.ctx, ["rh", "achats"]);
    expect((await items(BUYER.org.id)).map((i) => i.name)).not.toContain("Beurre doux 82 %");
    const audit = await db.execute(
      sql`SELECT count(*)::int AS n FROM audit_log WHERE organization_id IS NULL AND action LIKE 'platform.catalog_%'`,
    );
    expect((audit.rows[0] as { n: number }).n).toBeGreaterThanOrEqual(5);
  });

  it("import d'un fichier : ajoute, met à jour, et « remplacer » supprime ce qui manque", async () => {
    const r = await importCatalog(
      ADMIN.userId,
      [
        csv([
          HEAD,
          [
            "S1 · Steak",
            "1,6",
            "Grossiste - Exemple",
            "1 pièce = 40 piece",
            "Actif",
            "Steak exemple",
            "Colis x40pcs",
            "1",
            "S1",
          ],
          [
            "S2 · Steak",
            "1,5",
            "Surgelé - Froid Exemple",
            "1 pièce = 40 piece",
            "Actif",
            "Steak exemple",
            "Colis x40pcs",
            "1",
            "S2",
          ],
          ["C1 · Crème", "4,2", "Grossiste - Exemple", "1 L = 1 L", "Actif", "Crème exemple", "Identique", "", "C1"],
        ]),
      ],
      { replace: true, fileName: "references.csv" },
    );
    expect([r.created, r.removed]).toEqual([2, 1]); // beurre absent du fichier : supprimé
    const cat = (await listCatalog(ADMIN.userId)).items.map((i) => [i.name, i.unit, i.packLabel, i.packSize]);
    expect(cat).toEqual(
      expect.arrayContaining([
        ["Steak exemple", "pièce", "Colis x40pcs", "40.0000"],
        ["Crème exemple", "L", null, null],
      ]),
    );
    expect(cat.find((c) => c[0] === "Beurre doux 82 %")).toBeUndefined();
    expect((await items(R1.org.id)).map((i) => i.name)).toEqual(
      expect.arrayContaining(["Steak exemple", "Crème exemple"]),
    );
    await expect(
      importCatalog(ADMIN.userId, [csv([["rien"]])], { replace: false, fileName: "x.csv" }),
    ).rejects.toBeInstanceOf(PlatformActionError);
  });
});
