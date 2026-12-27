import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { db, pool, schema } from "@/lib/db/pool";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { saveSupplierLogo } from "@/lib/services/purchasing/supplier-directory";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { setSupplierCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  exportSupplierPackage,
  importSupplierPackage,
  previewSupplierPackage,
} from "@/lib/services/purchasing/supplier-package";
import { PACKAGE_JSON, readSupplierPackage, SupplierPackageError } from "@/lib/purchasing/supplier-package";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// PNG 1 × 1 (fictif).
const PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let estA: string, estB: string, caveId: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Paquet");
  B = await makeTenant("NouveauResto");
  estA = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Paquet SAS" })).id,
      name: "Resto A",
    })
  ).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Nouveau SAS" })).id,
      name: "Resto B",
    })
  ).id;
  // Fournisseur complet (données fictives) : planning, franco en bouteilles, frais par paliers, logo, numéro client.
  const cave = await createSupplier(A.ctx, {
    name: "Cave Exemple",
    family: "Vins & Champagne",
    defaultCategory: "beverage",
    orderEmail: "commandes@cave.example",
    phone: "0102030405",
    orderCutoff: "14:00",
    leadTimeDays: 1,
    deliveryDays: [2, 4],
    orderNote: "Commande le dimanche pour le mardi",
    minOrderHt: "24",
    minOrderUnit: "bouteille",
    deliveryFeeMode: "tiers",
    deliveryFeeTiers: [
      { from: "0", fee: "15" },
      { from: "200", fee: "0" },
    ],
  });
  caveId = cave.id;
  await saveSupplierLogo(A.ctx, cave.id, PNG);
  await setSupplierCustomerRefs(A.ctx, cave.id, [{ establishmentId: estA, customerRef: "A-778" }]);
  const primeur = await createSupplier(A.ctx, {
    name: "Primeur Exemple",
    family: "Fruits et légumes",
    minOrderHt: "80",
    deliveryFeeMode: "percent",
    deliveryFeePercent: "3,5",
  });
  await createSupplier(A.ctx, { name: "Fournisseur Archivé" }).then((s) =>
    db.update(schema.suppliers).set({ archivedAt: new Date() }).where(eq(schema.suppliers.id, s.id)),
  );
  const [vin] = await db
    .insert(schema.purchaseItems)
    .values({
      organizationId: A.ctx.organizationId,
      name: "Vin rouge exemple",
      unit: "bouteille",
      category: "beverage",
      family: "Vins",
      vatRate: "0.2000",
      defaultSupplierId: cave.id,
    })
    .returning();
  const [tomate] = await db
    .insert(schema.purchaseItems)
    .values({
      organizationId: A.ctx.organizationId,
      name: "Tomates grappe",
      unit: "kg",
      category: "food",
      family: "Légumes",
    })
    .returning();
  await saveOffer(A.ctx, {
    itemId: vin!.id,
    supplierId: cave.id,
    supplierRef: "V1",
    priceHt: "8,50",
    contentQuantity: "1",
    contentUnit: "bouteille",
  });
  await saveOffer(A.ctx, {
    itemId: tomate!.id,
    supplierId: primeur.id,
    priceHt: "3,20",
    contentQuantity: "1",
    contentUnit: "kg",
  });
  await db.insert(schema.purchaseFamilies).values({
    organizationId: A.ctx.organizationId,
    familyKey: "vins",
    family: "Vins",
    position: 0,
    image: Buffer.from(PNG),
    imageMime: "image/png",
  });
  // Le nouveau restaurant a déjà un fournisseur du même nom, réglé à sa façon : jamais écrasé.
  await createSupplier(B.ctx, { name: "primeur exemple", orderCutoff: "10:00" });
});
afterAll(async () => {
  await pool.end();
});

describe("Exporter ses fournisseurs vers un autre établissement", () => {
  it("le paquet contient fiches, planning, logo, catégories et prix, jamais les numéros client ni les fournisseurs archivés", async () => {
    const { bytes, suppliers, offers } = await exportSupplierPackage(A.ctx);
    expect([suppliers, offers]).toEqual([2, 2]);
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual(
      [
        "LISEZ-MOI.txt",
        PACKAGE_JSON,
        "categories/vins.png",
        "fournisseurs.xlsx",
        "logos/cave-exemple.png",
        "mercuriale.xlsx",
      ].sort(),
    );
    const json = strFromU8(files[PACKAGE_JSON]!);
    expect(json).not.toContain("A-778");
    expect(json).not.toContain("Archivé");
    const pkg = readSupplierPackage(bytes);
    const cave = pkg.data.suppliers.find((s) => s.name === "Cave Exemple")!;
    expect(cave).toMatchObject({
      deliveryDays: [2, 4],
      leadTimeDays: 1,
      orderCutoff: "14:00",
      minOrderUnit: "bouteille",
      deliveryFeeMode: "tiers",
      logo: "logos/cave-exemple.png",
    });
    expect(pkg.images.get("logos/cave-exemple.png")).toEqual(PNG);
  });

  it("refuse un fichier qui n'est pas un paquet ALTAIR, et un rôle sans droit d'achat", async () => {
    expect(() => readSupplierPackage(new Uint8Array([1, 2, 3]))).toThrow(SupplierPackageError);
    await expect(exportSupplierPackage({ ...A.ctx, role: "staff" })).rejects.toThrow(PermissionDeniedError);
  });

  it("aperçu puis import dans un autre compte : numéro client propre au nouveau restaurant, aucun doublon, fiche existante non écrasée", async () => {
    const pkg = readSupplierPackage((await exportSupplierPackage(A.ctx)).bytes);
    const p = await previewSupplierPackage(B.ctx, pkg, [{ id: estB, name: "Resto B" }]);
    expect(p.newSuppliers).toBe(1);
    expect(p.suppliers.find((s) => s.name === "Primeur Exemple")!.existingId).not.toBeNull();
    const caveKey = pkg.data.suppliers.find((s) => s.name === "Cave Exemple")!.key;
    const r = await importSupplierPackage(B.ctx, pkg, {
      withMercuriale: true,
      establishmentId: estB,
      customerRefs: { [caveKey]: "B-123" },
      fileName: "x.zip",
    });
    expect([r.suppliersCreated, r.logos, r.productsCreated, r.offers, r.categories, r.customerRefs]).toEqual([
      1, 1, 2, 2, 1, 1,
    ]);
    const sups = await db
      .select()
      .from(schema.suppliers)
      .where(eq(schema.suppliers.organizationId, B.ctx.organizationId));
    const cave = sups.find((s) => s.name === "Cave Exemple")!;
    expect([
      cave.orderCutoff,
      cave.leadTimeDays,
      cave.deliveryDays,
      cave.minOrderUnit,
      cave.orderNote,
      cave.deliveryFeeMode,
      cave.customerRef,
    ]).toEqual(["14:00", 1, [2, 4], "bouteille", "Commande le dimanche pour le mardi", "tiers", null]);
    expect(new Number(cave.minOrderQuantity).valueOf()).toBe(24);
    const primeur = sups.find((s) => s.name === "primeur exemple")!;
    expect(primeur.orderCutoff).toBe("10:00");
    expect(primeur.minOrderHt).not.toBeNull();
    const ref = await db
      .select()
      .from(schema.supplierCustomerRefs)
      .where(eq(schema.supplierCustomerRefs.organizationId, B.ctx.organizationId));
    expect(ref.map((x) => [x.establishmentId, x.customerRef])).toEqual([[estB, "B-123"]]);
    const logo = await db
      .select()
      .from(schema.supplierLogos)
      .where(
        and(
          eq(schema.supplierLogos.organizationId, B.ctx.organizationId),
          eq(schema.supplierLogos.supplierId, cave.id),
        ),
      );
    expect(logo).toHaveLength(1);
    // Rien n'a bougé dans le compte d'origine.
    const refA = await db
      .select()
      .from(schema.supplierCustomerRefs)
      .where(eq(schema.supplierCustomerRefs.supplierId, caveId));
    expect(refA.map((x) => x.customerRef)).toEqual(["A-778"]);

    const again = await importSupplierPackage(B.ctx, pkg, {
      withMercuriale: true,
      establishmentId: estB,
      customerRefs: {},
      fileName: "x.zip",
    });
    expect([again.suppliersCreated, again.logos, again.productsCreated, again.offers, again.categories]).toEqual([
      0, 0, 0, 0, 0,
    ]);
    expect(
      await db.select().from(schema.suppliers).where(eq(schema.suppliers.organizationId, B.ctx.organizationId)),
    ).toHaveLength(2);
  });

  it("sans la mercuriale : seulement les fiches ; un numéro client exige un établissement du compte", async () => {
    const C = await makeTenant("SansMercu");
    const pkg = readSupplierPackage((await exportSupplierPackage(A.ctx)).bytes);
    const r = await importSupplierPackage(C.ctx, pkg, {
      withMercuriale: false,
      establishmentId: null,
      customerRefs: {},
      fileName: "x.zip",
    });
    expect([r.suppliersCreated, r.productsCreated, r.offers]).toEqual([2, 0, 0]);
    expect(r.skipped).toEqual([]);
    // Prix demandés sans le droit de modifier les produits : dit dans le résultat, pas laissé de côté en silence (C03-334).
    const permissions = new Set(["purchases.view", "purchases.manage"] as const);
    const limited = await importSupplierPackage({ ...C.ctx, role: "manager", permissions }, pkg, {
      withMercuriale: true,
      establishmentId: null,
      customerRefs: {},
      fileName: "x.zip",
    });
    expect(limited.offers).toBe(0);
    expect(limited.skipped).toEqual(["produits et prix (votre accès ne permet pas de modifier les produits)"]);
    await expect(
      importSupplierPackage(C.ctx, pkg, {
        withMercuriale: false,
        establishmentId: estA,
        customerRefs: { s1: "X" },
        fileName: "x.zip",
      }),
    ).rejects.toThrow();
  });

  it("reconnaît un fournisseur renommé par son SIRET : aucun doublon", async () => {
    const D = await makeTenant("ParSiret");
    const pkg = readSupplierPackage((await exportSupplierPackage(A.ctx)).bytes);
    const cave = pkg.data.suppliers.find((s) => s.name === "Cave Exemple")!;
    cave.siret = "12345678901234";
    await createSupplier(D.ctx, { name: "Cave Exemple SARL (nom local)", siret: "12345678901234" });
    const p = await previewSupplierPackage(D.ctx, pkg, []);
    expect(p.suppliers.find((s) => s.key === cave.key)!.existingId).not.toBeNull();
    const r = await importSupplierPackage(D.ctx, pkg, {
      withMercuriale: false,
      establishmentId: null,
      customerRefs: {},
      fileName: "x.zip",
    });
    expect(r.suppliersCreated).toBe(1);
  });
});

describe("Produit déjà archivé dans le restaurant qui importe (C03-080)", () => {
  it("il est nommé dans le résultat au lieu de disparaître avec son prix", async () => {
    const C = await makeTenant("ArchiveResto");
    await db.insert(schema.purchaseItems).values({
      organizationId: C.ctx.organizationId,
      name: "Tomates grappe",
      unit: "kg",
      category: "food",
      archivedAt: new Date(),
    });
    const pkg = readSupplierPackage((await exportSupplierPackage(A.ctx)).bytes);
    const r = await importSupplierPackage(C.ctx, pkg, {
      withMercuriale: true,
      establishmentId: null,
      customerRefs: {},
      fileName: "paquet.zip",
    });
    expect(r.skipped).toEqual(["Tomates grappe (produit archivé, à réactiver)"]);
    expect([r.productsCreated, r.offers]).toEqual([1, 1]);
  });
});

describe("Fournisseur habituel non repris (CMD-356)", () => {
  it("la référence de ce fournisseur ne reste pas sur le produit créé", async () => {
    const E = await makeTenant("PrimeurSeul");
    const pkg = readSupplierPackage((await exportSupplierPackage(A.ctx)).bytes);
    const key = (name: string) => pkg.data.suppliers.find((s) => s.name === name)!.key;
    // Tomates : habituelles chez la Cave (réf. T-CAVE), vendues aussi par le primeur, seul repris ici.
    Object.assign(
      pkg.data.items.find((i) => i.name === "Tomates grappe")!,
      {
        defaultSupplierKey: key("Cave Exemple"),
        supplierRef: "T-CAVE",
      },
    );
    const opts = { withMercuriale: true, establishmentId: null, customerRefs: {}, fileName: "x.zip" };
    const read = async (org: string) => {
      const I = schema.purchaseItems;
      const [row] = await db
        .select({ sup: I.defaultSupplierId, ref: I.supplierRef })
        .from(I)
        .where(and(eq(I.organizationId, org), eq(I.name, "Tomates grappe")));
      return row!;
    };
    await importSupplierPackage(E.ctx, pkg, { ...opts, only: [key("Primeur Exemple")] });
    expect(await read(E.ctx.organizationId)).toEqual({ sup: null, ref: null });
    // Tout repris : le fournisseur habituel et sa référence suivent.
    const F = await makeTenant("ToutRepris");
    await importSupplierPackage(F.ctx, pkg, opts);
    const all = await read(F.ctx.organizationId);
    expect([all.sup !== null, all.ref]).toEqual([true, "T-CAVE"]);
  });
});
