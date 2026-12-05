import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createSupplier } from "@/lib/services/purchases";
import { fetchSupplierLogos, importCatalogue, previewCatalogue } from "@/lib/services/supplier-import";
import { suppliersFromWorkbook, articlesFromTable, type CatalogueFile } from "@/lib/imports/supplier-file";
import { supplierLogo } from "@/lib/services/supplier-directory";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;

// Export fictif en onglets (noms et adresses inventés).
const sheets = [
  { name: "Fournisseurs", rows: [["Identifiant Fournisseur", "Nom du fournisseur"], ["f1", "Boisson - Cave Exemple"], ["f2", "Fruits & Légumes - Primeur Exemple"], ["f3", "Épicerie - Déjà Là"]] },
  { name: "Profils", rows: [
    ["Identifiant Fournisseur", "Nom du fournisseur", "Identifiant du profil", "Nom du profil", "Montant minimum de commande H.T", "Frais de livraison H.T", "Annuler les frais de livraison si la commande est supérieure au minimum de commande"],
    ["f1", "Boisson - Cave Exemple", "p1", "Cave autre site", "300", "0", "Non"],
    ["f1", "Boisson - Cave Exemple", "p2", "Cave site", "150", "15", "Oui"],
    ["f2", "Fruits & Légumes - Primeur Exemple", "p3", "Primeur", "0", "0", "Oui"],
    ["f3", "Épicerie - Déjà Là", "p4", "Déjà", "80", "0", "Non"]] },
  { name: "Sites", rows: [["Identifiant Fournisseur", "Nom du fournisseur", "Identifiant du profil", "Nom du profil", "Identifiant du site", "Nom du site", "Référence client"], ["f1", "x", "p2", "Cave site", "s1", "Mon restaurant", "C-778"]] },
  { name: "Contacts", rows: [
    ["Identifiant Fournisseur", "Nom du fournisseur", "Identifiant du profil", "Nom du profil", "Nom", "Adresse mail", "Téléphone", "Reçoit les bons de commande"],
    ["f1", "x", "p1", "x", "Autre site", "autre@cave.example", "", "Oui"],
    ["f1", "x", "p2", "x", "Service commandes", "commandes@cave.example", "0102030405", "Oui"],
    ["f1", "x", "p2", "x", "Compta", "compta@cave.example", "", "Non"],
    ["f2", "x", "p3", "x", "Primeur", "primeur@gmail.com", "", "Oui"],
    ["f3", "x", "p4", "x", "Déjà", "bons@deja.example", "", "Oui"]] },
];
const articles = articlesFromTable([
  ["Identifiant du fournisseur", "Nom du fournisseur", "Nom", "Code article", "Prix HT", "Conditionnement de facturation", "Équivalence avec l'unité de stockage", "Statut"],
  ["f1", "Boisson - Cave Exemple", "Vin rouge exemple", "V1", "8.5", "Bouteille", "0.75", "enabled"],
  ["f1", "Boisson - Cave Exemple", "Eau gazeuse", "E1", "12", "Colis x24", "24", "enabled"],
  ["f2", "Fruits & Légumes - Primeur Exemple", "Tomates grappe", "", "3.2", "Kg", "1", "enabled"],
  ["f2", "Fruits & Légumes - Primeur Exemple", "Farine T55", "F5", "5.10", "Sac 5kg", "5", "enabled"],
  ["f2", "Fruits & Légumes - Primeur Exemple", "Ancien article", "", "1", "Kg", "1", "disabled"],
]);
const file = (): CatalogueFile => ({ suppliers: suppliersFromWorkbook(sheets)!, articles: articles.map((a) => ({ ...a })) });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Import");
  B = await makeTenant("AutreImport");
  await createSupplier(A.ctx, { name: "Déjà Là" });
});
afterAll(async () => { await pool.end(); });

describe("Import des fournisseurs et articles", () => {
  it("lit l'export : profil du site, adresses qui reçoivent les bons, minimum, frais offerts au minimum, numéro client", () => {
    const f = file();
    const cave = f.suppliers.find((s) => s.key === "f1")!;
    expect(cave).toMatchObject({ name: "Cave Exemple", family: "Boisson", defaultCategory: "beverage", orderEmails: ["commandes@cave.example"], minOrderHt: "150.00", deliveryFeeHt: "15.00", feeWaivedAtMinimum: true, customerRef: "C-778", phone: "0102030405" });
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
    const sups = await db.select().from(schema.suppliers).where(eq(schema.suppliers.organizationId, A.ctx.organizationId));
    const cave = sups.find((s) => s.name === "Cave Exemple")!;
    expect([cave.orderEmail, cave.customerRef, cave.minOrderHt, cave.deliveryFeeMode]).toEqual(["commandes@cave.example", "C-778", "150.0000", "tiers"]);
    expect(cave.deliveryFeeTiers).toEqual([{ from: "0", fee: "15.00" }, { from: "150.00", fee: "0" }]);
    expect(sups.find((s) => s.name === "Déjà Là")!.orderEmail).toBe("bons@deja.example");
    const eau = (await db.select().from(schema.purchaseItems).where(and(eq(schema.purchaseItems.organizationId, A.ctx.organizationId), eq(schema.purchaseItems.name, "Eau gazeuse"))))[0]!;
    expect([eau.unit, eau.packLabel, eau.packSize, eau.defaultSupplierId]).toEqual(["pièce", "Colis", "24.0000", cave.id]);
    const [offer] = await db.select().from(schema.supplierOffers).where(eq(schema.supplierOffers.itemId, eau.id));
    expect([offer!.priceHt, offer!.contentQuantity, offer!.supplierRef]).toEqual(["12.000000", "24.0000", "E1"]);
    const again = await importCatalogue(A.ctx, file(), { effectiveDate: "2026-12-05", fileName: "export.xlsx" });
    expect([again.suppliersCreated, again.productsCreated]).toEqual([0, 0]);
    expect((await db.select().from(schema.suppliers).where(eq(schema.suppliers.organizationId, A.ctx.organizationId))).length).toBe(3);
    expect((await db.select().from(schema.supplierOffers).where(eq(schema.supplierOffers.organizationId, A.ctx.organizationId))).length).toBe(4);
  });

  it("réservé aux droits achats, isolé par organisation", async () => {
    await expect(importCatalogue({ ...A.ctx, role: "viewer" }, file(), { effectiveDate: "2026-12-05", fileName: "x" })).rejects.toBeInstanceOf(PermissionDeniedError);
    expect((await db.select().from(schema.suppliers).where(eq(schema.suppliers.organizationId, B.ctx.organizationId))).length).toBe(0);
  });

  it("logos : site du domaine des e-mails de commande (pas gmail), image vérifiée, rien pour une adresse interne", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(400).fill(1)]);
    const seen: string[] = [];
    const fetcher = async (url: string) => {
      seen.push(url);
      if (url === "https://www.cave.example/") return new Response('<html><head><link rel="apple-touch-icon" sizes="180x180" href="/icon-180.png"></head></html>', { status: 200 });
      if (url === "https://www.cave.example/icon-180.png") return new Response(png, { status: 200, headers: { "content-type": "image/png" } });
      if (url === "https://www.deja.example/") return new Response(null, { status: 302, headers: { location: "https://intranet.deja.example/" } });
      return new Response("", { status: 404 });
    };
    const hostOk = async (h: string) => !h.startsWith("intranet.");
    const r = await fetchSupplierLogos(A.ctx, null, { fetcher, hostOk });
    expect(r.found).toBe(1);
    expect(seen.some((u) => u.includes("gmail"))).toBe(false);
    expect(seen.some((u) => u.includes("intranet"))).toBe(false);
    const cave = (await db.select().from(schema.suppliers).where(and(eq(schema.suppliers.organizationId, A.ctx.organizationId), eq(schema.suppliers.name, "Cave Exemple"))))[0]!;
    expect((await supplierLogo(A.ctx, cave.id))!.mime).toBe("image/png");
  });
});
