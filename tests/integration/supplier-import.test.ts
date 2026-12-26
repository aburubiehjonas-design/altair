import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createSupplier, setSupplierArchived } from "@/lib/services/purchasing/purchases-fournisseurs";
import {
  fetchSupplierLogos,
  importCatalogue,
  previewCatalogue,
  readCatalogue,
} from "@/lib/services/purchasing/supplier-import";
import { previewPriceList } from "@/lib/services/purchasing/price-import";
import { suppliersFromWorkbook, articlesFromTable, type CatalogueFile } from "@/lib/imports/supplier-file";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { orderingCatalog, submitCart } from "@/lib/services/purchasing/order-catalog";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { supplierLogo } from "@/lib/services/purchasing/supplier-directory";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;

// Export fictif en onglets (noms et adresses inventés).
const sheets = [
  {
    name: "Fournisseurs",
    rows: [
      ["Identifiant Fournisseur", "Nom du fournisseur"],
      ["f1", "Boisson - Cave Exemple"],
      ["f2", "Fruits & Légumes - Primeur Exemple"],
      ["f3", "Épicerie - Déjà Là"],
    ],
  },
  {
    name: "Profils",
    rows: [
      [
        "Identifiant Fournisseur",
        "Nom du fournisseur",
        "Identifiant du profil",
        "Nom du profil",
        "Montant minimum de commande H.T",
        "Frais de livraison H.T",
        "Annuler les frais de livraison si la commande est supérieure au minimum de commande",
      ],
      ["f1", "Boisson - Cave Exemple", "p1", "Cave autre site", "300", "0", "Non"],
      ["f1", "Boisson - Cave Exemple", "p2", "Cave site", "150", "15", "Oui"],
      ["f2", "Fruits & Légumes - Primeur Exemple", "p3", "Primeur", "0", "0", "Oui"],
      ["f3", "Épicerie - Déjà Là", "p4", "Déjà", "80", "0", "Non"],
    ],
  },
  {
    name: "Sites",
    rows: [
      [
        "Identifiant Fournisseur",
        "Nom du fournisseur",
        "Identifiant du profil",
        "Nom du profil",
        "Identifiant du site",
        "Nom du site",
        "Référence client",
      ],
      ["f1", "x", "p2", "Cave site", "s1", "Mon restaurant", "C-778"],
    ],
  },
  {
    name: "Contacts",
    rows: [
      [
        "Identifiant Fournisseur",
        "Nom du fournisseur",
        "Identifiant du profil",
        "Nom du profil",
        "Nom",
        "Adresse mail",
        "Téléphone",
        "Reçoit les bons de commande",
      ],
      ["f1", "x", "p1", "x", "Autre site", "autre@cave.example", "", "Oui"],
      ["f1", "x", "p2", "x", "Service commandes", "commandes@cave.example", "0102030405", "Oui"],
      ["f1", "x", "p2", "x", "Compta", "compta@cave.example", "", "Non"],
      ["f2", "x", "p3", "x", "Primeur", "primeur@gmail.com", "", "Oui"],
      ["f3", "x", "p4", "x", "Déjà", "bons@deja.example", "", "Oui"],
    ],
  },
];
const articles = articlesFromTable([
  [
    "Identifiant du fournisseur",
    "Nom du fournisseur",
    "Nom",
    "Code article",
    "Prix HT",
    "Conditionnement de facturation",
    "Équivalence avec l'unité de stockage",
    "Statut",
  ],
  ["f1", "Boisson - Cave Exemple", "Vin rouge exemple", "V1", "8.5", "Bouteille", "0.75", "enabled"],
  ["f1", "Boisson - Cave Exemple", "Eau gazeuse", "E1", "12", "Colis x24", "24", "enabled"],
  ["f2", "Fruits & Légumes - Primeur Exemple", "Tomates grappe", "", "3.2", "Kg", "1", "enabled"],
  ["f2", "Fruits & Légumes - Primeur Exemple", "Farine T55", "F5", "5.10", "Sac 5kg", "5", "enabled"],
  ["f2", "Fruits & Légumes - Primeur Exemple", "Ancien article", "", "1", "Kg", "1", "disabled"],
]);
const file = (): CatalogueFile => ({
  suppliers: suppliersFromWorkbook(sheets)!,
  articles: articles.map((a) => ({ ...a })),
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Import");
  B = await makeTenant("AutreImport");
  await createSupplier(A.ctx, { name: "Déjà Là" });
});
afterAll(async () => {
  await pool.end();
});

describe("Import des fournisseurs et articles", () => {
  it("lit l'export : profil du site, adresses qui reçoivent les bons, minimum, frais offerts au minimum, numéro client", () => {
    const f = file();
    const cave = f.suppliers.find((s) => s.key === "f1")!;
    expect(cave).toMatchObject({
      name: "Cave Exemple",
      family: "Boisson",
      defaultCategory: "beverage",
      orderEmails: ["commandes@cave.example"],
      minOrderHt: "150.00",
      deliveryFeeHt: "15.00",
      feeWaivedAtMinimum: true,
      customerRef: "C-778",
      phone: "0102030405",
    });
    expect(f.articles.map((a) => [a.name, a.unit, a.packLabel, a.packSize, a.unitPriceHt])).toEqual([
      ["Vin rouge exemple", "bouteille", null, null, "8.500000"],
      ["Eau gazeuse", "pièce", "Colis", "24.0000", "0.500000"],
      ["Tomates grappe", "kg", null, null, "3.200000"],
      ["Farine T55", "kg", "Sac", "5.0000", "1.020000"],
    ]);
  });

  it("aperçu : nouveaux et déjà présents, nombre d'articles", async () => {
    const p = await previewCatalogue(A.ctx, file());
    expect(p.newSuppliers).toBe(2);
    expect(p.suppliers.find((s) => s.name === "Déjà Là")!.existingId).not.toBeNull();
    expect(p.suppliers.find((s) => s.name === "Cave Exemple")!.articles).toBe(2);
  });

  it("crée fournisseurs, produits et offres ; complète une fiche existante sans la dupliquer ; un second import ne duplique rien", async () => {
    const r = await importCatalogue(A.ctx, file(), { effectiveDate: "2026-12-05", fileName: "export.xlsx" });
    expect([r.suppliersCreated, r.suppliersCompleted, r.productsCreated, r.offers]).toEqual([2, 1, 4, 4]);
    const sups = await db
      .select()
      .from(schema.suppliers)
      .where(eq(schema.suppliers.organizationId, A.ctx.organizationId));
    const cave = sups.find((s) => s.name === "Cave Exemple")!;
    expect([cave.orderEmail, cave.customerRef, cave.minOrderHt, cave.deliveryFeeMode]).toEqual([
      "commandes@cave.example",
      "C-778",
      "150.0000",
      "tiers",
    ]);
    expect(cave.deliveryFeeTiers).toEqual([
      { from: "0", fee: "15.00" },
      { from: "150.00", fee: "0" },
    ]);
    expect(sups.find((s) => s.name === "Déjà Là")!.orderEmail).toBe("bons@deja.example");
    const eau = (
      await db
        .select()
        .from(schema.purchaseItems)
        .where(
          and(
            eq(schema.purchaseItems.organizationId, A.ctx.organizationId),
            eq(schema.purchaseItems.name, "Eau gazeuse"),
          ),
        )
    )[0]!;
    expect([eau.unit, eau.packLabel, eau.packSize, eau.defaultSupplierId]).toEqual([
      "pièce",
      "Colis",
      "24.0000",
      cave.id,
    ]);
    const [offer] = await db.select().from(schema.supplierOffers).where(eq(schema.supplierOffers.itemId, eau.id));
    expect([offer!.priceHt, offer!.contentQuantity, offer!.supplierRef]).toEqual(["12.000000", "24.0000", "E1"]);
    const again = await importCatalogue(A.ctx, file(), { effectiveDate: "2026-12-05", fileName: "export.xlsx" });
    expect([again.suppliersCreated, again.productsCreated]).toEqual([0, 0]);
    expect(
      (await db.select().from(schema.suppliers).where(eq(schema.suppliers.organizationId, A.ctx.organizationId)))
        .length,
    ).toBe(3);
    expect(
      (
        await db
          .select()
          .from(schema.supplierOffers)
          .where(eq(schema.supplierOffers.organizationId, A.ctx.organizationId))
      ).length,
    ).toBe(4);
  });

  it("références : un colis par fournisseur pour le même produit, commandé dans le bon colis ; une unité fausse déjà importée est corrigée (v0.225)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Import SAS" });
    const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Resto import" })).id;
    const csv = (name: string, rows: string[][]) => ({
      name,
      bytes: new TextEncoder().encode(rows.map((r) => r.join(";")).join("\n")),
    });
    // Produit déjà créé « à la pièce » par un ancien import (export produits sans conditionnement lisible), sans historique.
    await importCatalogue(
      A.ctx,
      readCatalogue([
        csv("ancien.csv", [
          ["Produit", "Prix HT", "Fournisseur", "Famille", "Conditionnement"],
          ["Carpaccio exemple", "9,96", "Grossiste - Exemple", "Viandes & volailles", "Colis"],
        ]),
      ]),
      { effectiveDate: "2026-12-05", fileName: "ancien.csv" },
    );
    const file2 = readCatalogue([
      csv("references.csv", [
        [
          "Référence fournisseur",
          "Prix HT",
          "Fournisseur",
          "Conditionnement",
          "Statut",
          "Produit associé",
          "Conditionnement commandé",
          "Unités par conditionnement",
          "Code article",
        ],
        [
          "S1 · Steak x40",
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
          "S2 · Steak 3kg",
          "1,93",
          "Surgelé - Froid Exemple",
          "1 kg = 6,667 piece",
          "Actif",
          "Steak exemple",
          "Colis X 3kg",
          "3",
          "S2",
        ],
        [
          "C1 · Carpaccio",
          "9,96",
          "Grossiste - Exemple",
          "1 pièce = 2,8 kg",
          "Actif",
          "Carpaccio exemple",
          "Colis",
          "1",
          "C1",
        ],
      ]),
    ]);
    const r = await importCatalogue(A.ctx, file2, {
      effectiveDate: "2026-12-06",
      fileName: "references.csv",
      replace: true,
    });
    expect([r.productsCreated, r.productsRepaired, r.offersRemoved]).toEqual([1, 1, 0]);
    const cat = await orderingCatalog(A.ctx, est, new Date("2026-12-06T09:00:00Z"));
    const steak = cat.items.find((i) => i.name === "Steak exemple")!;
    const name = (id: string) => cat.suppliers.find((s) => s.id === id)!.name;
    expect(steak.offers.map((o) => [name(o.supplierId), o.unitPriceHt, o.packLabel, o.packSize])).toEqual([
      ["Exemple", "1.600000", "Colis x40pcs", "40.0000"],
      ["Froid Exemple", "1.930000", "Colis X 3kg", "20.0000"],
    ]);
    const carp = cat.items.find((i) => i.name === "Carpaccio exemple")!;
    expect([carp.unit, carp.offers[0]!.packSize, carp.offers.length]).toEqual(["kg", "2.8000", 1]);
    // 2 colis chez le second fournisseur = 40 pièces (son colis de 20), pas 80.
    const second = steak.offers.find((o) => o.unitPriceHt === "1.930000")!;
    const [res] = await submitCart(
      A.ctx,
      { establishmentId: est, lines: [{ itemId: steak.itemId, supplierId: second.supplierId, amount: "2" }] },
      "Resto",
    );
    const o = await getOrder(A.ctx, res!.orderId);
    expect([
      o!.lines[0]!.line.packs,
      o!.lines[0]!.line.packSize,
      o!.lines[0]!.line.packLabel,
      o!.lines[0]!.line.quantity,
      o!.lines[0]!.line.lineHt,
    ]).toEqual(["2.0000", "20.0000", "Colis X 3kg", "40.0000", "77.2000"]);
    // Nouvelle mercuriale qui remplace l'ancienne : le steak disparaît de ce fournisseur, le carpaccio reste.
    const r3 = await importCatalogue(
      A.ctx,
      readCatalogue([
        csv("nouvelle.csv", [
          [
            "Référence fournisseur",
            "Prix HT",
            "Fournisseur",
            "Conditionnement",
            "Statut",
            "Produit associé",
            "Conditionnement commandé",
            "Unités par conditionnement",
            "Code article",
          ],
          [
            "C1 · Carpaccio",
            "10,20",
            "Grossiste - Exemple",
            "1 pièce = 2,8 kg",
            "Actif",
            "Carpaccio exemple",
            "Colis",
            "1",
            "C1",
          ],
        ]),
      ]),
      { effectiveDate: "2026-12-07", fileName: "nouvelle.csv", replace: true },
    );
    expect(r3.offersRemoved).toBe(1);
    const after = await orderingCatalog(A.ctx, est, new Date("2026-12-07T09:00:00Z"));
    expect(after.items.find((i) => i.name === "Steak exemple")!.offers.map((o) => o.unitPriceHt)).toEqual(["1.930000"]);
    expect(after.items.find((i) => i.name === "Carpaccio exemple")!.offers.map((o) => o.unitPriceHt)).toEqual([
      "10.200000",
    ]);
  });

  it("planning fournisseurs : règle de commande, franco, cas particulier et jours remplacent ceux de la fiche existante (v0.225)", async () => {
    const A = await makeTenant("planning");
    const existing = await createSupplier(A.ctx, {
      name: "Marée Planning",
      minOrderHt: "590",
      orderCutoff: "10:00",
      leadTimeDays: 3,
      deliveryDays: [1],
    });
    const enc = (rows: string[][]) => ({
      name: "planning.csv",
      bytes: new TextEncoder().encode(rows.map((r) => r.join(";")).join("\n")),
    });
    const file = readCatalogue([
      enc([
        [
          "Groupe",
          "Fournisseur",
          "Commande",
          "Franco",
          "Cas particulier",
          "Lun",
          "Mar",
          "Mer",
          "Jeu",
          "Ven",
          "Sam",
          "Dim",
        ],
        [
          "Cuisine",
          "Poissons - Marée Planning",
          "A/B · 23 h 45",
          "80,00 € HT",
          "Commande le samedi pour le mardi",
          "",
          "LIV",
          "LIV",
          "LIV",
          "LIV",
          "LIV",
          "",
        ],
        ["Boisson", "Cave Planning", "A/D · 12 h", "300 litres", "", "LIV", "LIV", "LIV", "LIV", "LIV", "", ""],
      ]),
    ]);
    const prev = await previewCatalogue(A.ctx, file);
    expect(prev.suppliers.find((s) => s.name === "Marée Planning")?.existingId).toBe(existing.id);
    const r = await importCatalogue(A.ctx, file, { effectiveDate: "2026-12-06", fileName: "planning.csv" });
    expect([r.suppliersCreated, r.suppliersCompleted]).toEqual([1, 1]);
    const rows = await db
      .select()
      .from(schema.suppliers)
      .where(eq(schema.suppliers.organizationId, A.ctx.organizationId));
    const m = rows.find((x) => x.name === "Marée Planning")!,
      c = rows.find((x) => x.name === "Cave Planning")!;
    expect([m.minOrderHt, m.orderCutoff, m.leadTimeDays, m.deliveryDays, m.orderNote, m.family]).toEqual([
      "80.0000",
      "23:45",
      1,
      [2, 3, 4, 5, 6],
      "Commande le samedi pour le mardi",
      "Poissons",
    ]);
    expect([c.minOrderHt, c.orderCutoff, c.leadTimeDays, c.deliveryDays, c.orderNote, c.defaultCategory]).toEqual([
      null,
      "12:00",
      3,
      [1, 2, 3, 4, 5],
      "Franco : 300 litres",
      "beverage",
    ]);
  });

  it("réservé aux droits achats, isolé par organisation", async () => {
    await expect(
      importCatalogue({ ...A.ctx, role: "viewer" }, file(), { effectiveDate: "2026-12-05", fileName: "x" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(
      (await db.select().from(schema.suppliers).where(eq(schema.suppliers.organizationId, B.ctx.organizationId)))
        .length,
    ).toBe(0);
  });

  it("logos : site du domaine des e-mails de commande (pas gmail), image vérifiée, rien pour une adresse interne", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(400).fill(1)]);
    const seen: string[] = [];
    const fetcher = async (url: string) => {
      seen.push(url);
      if (url === "https://www.cave.example/")
        return new Response(
          '<html><head><link rel="apple-touch-icon" sizes="180x180" href="/icon-180.png"></head></html>',
          { status: 200 },
        );
      if (url === "https://www.cave.example/icon-180.png")
        return new Response(png, { status: 200, headers: { "content-type": "image/png" } });
      if (url === "https://www.deja.example/")
        return new Response(null, { status: 302, headers: { location: "https://intranet.deja.example/" } });
      return new Response("", { status: 404 });
    };
    const hostOk = async (h: string) => !h.startsWith("intranet.");
    const r = await fetchSupplierLogos(A.ctx, null, { fetcher, hostOk });
    expect(r.found).toBe(1);
    expect(r.withoutSite).toBeGreaterThanOrEqual(1); // fournisseur en gmail : pas de site, signalé (v0.229)
    expect(r.left).toBe(0);
    expect(seen.some((u) => u.includes("gmail"))).toBe(false);
    expect(seen.some((u) => u.includes("intranet"))).toBe(false);
    const cave = (
      await db
        .select()
        .from(schema.suppliers)
        .where(
          and(eq(schema.suppliers.organizationId, A.ctx.organizationId), eq(schema.suppliers.name, "Cave Exemple")),
        )
    )[0]!;
    expect((await supplierLogo(A.ctx, cave.id))!.mime).toBe("image/png");
  });

  it("fournisseur archivé : annoncé, réactivé par l'import, et laissé de côté sans accès à tous les établissements (C03-195)", async () => {
    const vieux = (await createSupplier(A.ctx, { name: "Vieux Primeur" })).id;
    await setSupplierArchived(A.ctx, vieux, true);
    const f = (): CatalogueFile => ({
      suppliers: [{ ...file().suppliers[0]!, key: "v", name: "VIEUX PRIMEUR" }],
      articles: [{ ...articles[2]!, supplierKey: "v" }],
    });
    expect((await previewCatalogue(A.ctx, f())).suppliers[0]).toMatchObject({ existingId: vieux, archived: true });
    const limite = await importCatalogue({ ...A.ctx, establishmentIds: [] }, f(), {
      effectiveDate: "2026-12-08",
      fileName: "vieux.xlsx",
    });
    expect([limite.suppliersRestored, limite.offers, limite.skipped.length]).toEqual([0, 0, 1]);
    const r = await importCatalogue(A.ctx, f(), { effectiveDate: "2026-12-08", fileName: "vieux.xlsx" });
    expect([r.suppliersCreated, r.suppliersRestored, r.offers]).toEqual([0, 1, 1]);
    const [s] = await db.select().from(schema.suppliers).where(eq(schema.suppliers.id, vieux));
    expect(s!.archivedAt).toBeNull();
  });

  it("deux fournisseurs et deux produits écrits en chinois restent distincts (C03-197)", async () => {
    const f: CatalogueFile = {
      suppliers: ["东方食品", "海鲜批发"].map((name, i) => ({ ...file().suppliers[1]!, key: `c${i}`, name })),
      articles: ["豆腐", "面条"].map((name) => ({ ...articles[2]!, supplierKey: "c0", name })),
    };
    const r = await importCatalogue(A.ctx, f, { effectiveDate: "2026-12-09", fileName: "chine.xlsx" });
    expect([r.suppliersCreated, r.productsCreated, r.offers]).toEqual([2, 2, 2]);
    const again = await previewCatalogue(A.ctx, f);
    expect(new Set(again.suppliers.map((x) => x.existingId)).size).toBe(2);
    const id = again.suppliers.find((x) => x.name === "东方食品")!.existingId!;
    const lines = await previewPriceList(
      A.ctx,
      id,
      ["面条", "豆腐", "海带", "木耳"].map((name, i) => ({
        line: i + 2,
        ref: null,
        name,
        unit: "kg",
        price: "4",
        rawPrice: "4",
      })) as never,
      "unit",
    );
    expect(lines.map((l) => l.item?.name ?? l.status)).toEqual(["面条", "豆腐", "non_reconnu", "non_reconnu"]);
  });
});
