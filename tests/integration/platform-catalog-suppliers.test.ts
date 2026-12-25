import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import {
  createCatalogItem,
  createCatalogSupplier,
  listOrganizationSuppliers,
  setOrganizationSuppliers,
  deleteCatalogOffer,
  deleteCatalogSupplier,
  importCatalog,
  listCatalogSuppliers,
  saveCatalogOffer,
  setCatalogSupplierHidden,
  updateCatalogSupplier,
} from "@/lib/services/platform/platform-catalog";
import { formStamp, registerRestaurant } from "@/lib/services/account/signup";
import { connectPlatformMailbox, makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (jamais de vrais fournisseurs ni de vrais prix dans le dépôt).
let ADMIN: Awaited<ReturnType<typeof makeTenant>>;
let R1: Awaited<ReturnType<typeof makeTenant>>;
let R2: Awaited<ReturnType<typeof makeTenant>>;
const suppliersOf = (orgId: string) =>
  db
    .select()
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.organizationId, orgId), isNull(schema.suppliers.archivedAt)));
const offersOf = (orgId: string) =>
  db
    .select()
    .from(schema.supplierOffers)
    .where(and(eq(schema.supplierOffers.organizationId, orgId), isNull(schema.supplierOffers.archivedAt)));
const itemsOf = (orgId: string) =>
  db
    .select()
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.organizationId, orgId), isNull(schema.purchaseItems.archivedAt)));
const history = (offerId: string) =>
  db.select().from(schema.supplierOfferPrices).where(eq(schema.supplierOfferPrices.offerId, offerId));
const csv = (name: string, rows: string[][]) => ({
  name,
  bytes: new TextEncoder().encode(rows.map((r) => r.join(";")).join("\n")),
});

beforeAll(async () => {
  await resetTestDatabase();
  ADMIN = await makeTenant("Altair");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, ADMIN.userId));
  await connectPlatformMailbox(ADMIN.org.id);
  await db
    .update(schema.organizations)
    .set({ isTest: true, modulePacks: ["haccp"] })
    .where(eq(schema.organizations.id, ADMIN.org.id));
  R1 = await makeTenant("Bistrot");
  R2 = await makeTenant("Brasserie");
});
afterAll(async () => {
  await pool.end();
});

describe("base Achats commune : fournisseurs et prix partagés (v0.227)", () => {
  it("une fiche ajoutée arrive chez chaque abonné ; une modification est reportée champ par champ", async () => {
    await expect(createCatalogSupplier(R1.userId, { name: "Primeur Exemple" })).rejects.toBeInstanceOf(
      PlatformAccessError,
    );
    const { supplier, restaurants } = await createCatalogSupplier(ADMIN.userId, {
      name: "Primeur Exemple",
      family: "Fruits et légumes",
      orderEmail: "commandes@primeur.example",
      minOrderHt: "150",
      orderCutoff: "21:00",
      leadTimeDays: 1,
      deliveryDays: [2, 4, 6],
    });
    expect(restaurants).toBe(2);
    expect(await suppliersOf(ADMIN.org.id)).toHaveLength(0); // HACCP seulement : pas abonné Achats
    const [s1] = await suppliersOf(R1.org.id);
    expect([
      s1!.name,
      s1!.orderEmail,
      s1!.minOrderHt,
      s1!.orderCutoff,
      s1!.deliveryDays,
      s1!.platformSupplierId,
    ]).toEqual(["Primeur Exemple", "commandes@primeur.example", "150.0000", "21:00", [2, 4, 6], supplier.id]);
    // R1 a négocié son franco et a son numéro client : la base ne les touche pas.
    await db
      .update(schema.suppliers)
      .set({ minOrderHt: "90", customerRef: "CLI-1" })
      .where(eq(schema.suppliers.id, s1!.id));
    const up = await updateCatalogSupplier(ADMIN.userId, supplier.id, {
      name: "Primeur Exemple",
      family: "Fruits et légumes",
      orderEmail: "commandes@primeur.example",
      minOrderHt: "200",
      orderCutoff: "20:00",
      leadTimeDays: 1,
      deliveryDays: [2, 4, 6],
      orderNote: "Commande la veille avant 20 h",
    });
    expect(up.restaurants).toBe(2);
    const [a] = await suppliersOf(R1.org.id),
      [b] = await suppliersOf(R2.org.id);
    expect([a!.minOrderHt, a!.orderCutoff, a!.orderNote, a!.customerRef]).toEqual([
      "90.0000",
      "20:00",
      "Commande la veille avant 20 h",
      "CLI-1",
    ]);
    expect([b!.minOrderHt, b!.orderCutoff]).toEqual(["200.0000", "20:00"]);
  });

  it("un prix ajouté arrive avec son historique ; une hausse suit sauf chez le restaurant qui a négocié", async () => {
    const { suppliers } = await listCatalogSuppliers(ADMIN.userId);
    const primeur = suppliers.find((s) => s.name === "Primeur Exemple")!;
    const { item } = await createCatalogItem(ADMIN.userId, {
      name: "Courgette exemple",
      unit: "kg",
      family: "Fruits et légumes",
    });
    const { offer, restaurants } = await saveCatalogOffer(ADMIN.userId, null, {
      supplierId: primeur.id,
      itemId: item.id,
      supplierRef: "CG-1",
      priceHt: "12,00",
      contentQuantity: "5",
      packLabel: "Colis",
    });
    expect(restaurants).toBe(2);
    const [o1] = await offersOf(R1.org.id);
    expect([o1!.priceHt, o1!.contentQuantity, o1!.packLabel, o1!.platformOfferId]).toEqual([
      "12.000000",
      "5.0000",
      "Colis",
      offer.id,
    ]);
    expect(await history(o1!.id)).toHaveLength(1);
    const [i1] = await itemsOf(R1.org.id);
    expect([i1!.catalogPriceHt, i1!.defaultSupplierId]).toEqual(["2.400000", o1!.supplierId]); // 12 € / 5 kg
    // R2 négocie : 11 €.
    const [o2] = await offersOf(R2.org.id);
    await db.update(schema.supplierOffers).set({ priceHt: "11.000000" }).where(eq(schema.supplierOffers.id, o2!.id));
    const up = await saveCatalogOffer(ADMIN.userId, offer.id, {
      supplierId: primeur.id,
      itemId: item.id,
      supplierRef: "CG-1",
      priceHt: "13",
      contentQuantity: "5",
      packLabel: "Colis",
    });
    expect(up.restaurants).toBe(1);
    expect((await offersOf(R1.org.id))[0]!.priceHt).toBe("13.000000");
    expect(await history(o1!.id)).toHaveLength(2);
    expect((await itemsOf(R1.org.id))[0]!.catalogPriceHt).toBe("2.600000");
    expect((await offersOf(R2.org.id))[0]!.priceHt).toBe("11.000000");
    // Suppression du prix : retiré chez R1, gardé chez R2 (prix négocié).
    const del = await deleteCatalogOffer(ADMIN.userId, offer.id);
    expect(del.restaurants).toBe(1);
    expect(await offersOf(R1.org.id)).toHaveLength(0);
    expect(await offersOf(R2.org.id)).toHaveLength(1);
    await saveCatalogOffer(ADMIN.userId, null, {
      supplierId: primeur.id,
      itemId: item.id,
      supplierRef: "CG-2",
      priceHt: "13",
      contentQuantity: "5",
    });
  });

  it("inscription (v0.336) : départ vide, aucun fournisseur ni prix copié ; supprimé : archivé chez qui ne l'utilise pas", async () => {
    const hidden = await createCatalogSupplier(ADMIN.userId, { name: "Caviste Exemple", defaultCategory: "beverage" });
    await setCatalogSupplierHidden(ADMIN.userId, hidden.supplier.id, true);
    const ip = "198.51.100.78";
    const r = await registerRestaurant(
      {
        companyName: "SAS Fournis",
        establishmentName: "Le Fournis",
        city: "Lyon",
        firstName: "Sam",
        lastName: "Durand",
        email: "fournis-base@test.local",
        password: "MotDePasseTest-123",
        acceptTerms: true,
        modulePacks: ["achats"],
      },
      { ip, userAgent: "vitest" },
      { stamp: formStamp(Date.now() - 10_000, ip), honeypot: "" },
    );
    expect(r).toMatchObject({ ok: true, outcome: "created" });
    const orgId = (r as { organizationId: string }).organizationId;
    expect(await suppliersOf(orgId)).toEqual([]);
    expect(await offersOf(orgId)).toEqual([]);
    const primeur = (await listCatalogSuppliers(ADMIN.userId)).suppliers.find((s) => s.name === "Primeur Exemple")!;
    const del = await deleteCatalogSupplier(ADMIN.userId, primeur.id);
    expect(del.restaurants).toBe(1); // R1 ; R2 garde sa fiche (prix négocié encore actif) ; le nouveau n'a rien reçu
    expect(await suppliersOf(orgId)).toHaveLength(0);
    expect((await suppliersOf(R2.org.id)).map((s) => s.name).sort()).toEqual(["Caviste Exemple", "Primeur Exemple"]); // Caviste ajouté avant d'être masqué
  });

  it("import : fournisseurs, planning et prix entrent dans la base et chez les abonnés", async () => {
    const fournisseurs = csv("fournisseurs.csv", [
      ["Fournisseur", "E-mail", "Franco", "Numéro client"],
      ["Crèmerie - Laiterie Exemple", "cmd@laiterie.example", "120", "C-99"],
    ]);
    const refs = csv("references.csv", [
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
        "L1 · Crème",
        "4,2",
        "Crèmerie - Laiterie Exemple",
        "1 L = 1 L",
        "Actif",
        "Crème exemple",
        "Identique",
        "",
        "L1",
      ],
    ]);
    const r = await importCatalog(ADMIN.userId, [fournisseurs, refs], {
      replace: false,
      fileName: "fournisseurs.csv + references.csv",
    });
    expect([r.suppliersCreated, r.pricesCreated]).toEqual([1, 1]);
    const base = (await listCatalogSuppliers(ADMIN.userId)).suppliers.find((s) => s.name === "Laiterie Exemple")!;
    expect([base.family, base.orderEmail, base.minOrderHt]).toEqual(["Crèmerie", "cmd@laiterie.example", "120.0000"]);
    const s1 = (await suppliersOf(R1.org.id)).find((s) => s.name === "Laiterie Exemple")!;
    expect(s1.customerRef).toBeNull(); // numéro client jamais partagé
    const o1 = (await offersOf(R1.org.id)).find((o) => o.supplierId === s1.id)!;
    expect([o1.priceHt, o1.contentUnit]).toEqual(["4.200000", "L"]);
    // Nouveau prix dans un second fichier : suit chez R1.
    const refs2 = csv("references.csv", [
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
        "L1 · Crème",
        "4,5",
        "Crèmerie - Laiterie Exemple",
        "1 L = 1 L",
        "Actif",
        "Crème exemple",
        "Identique",
        "",
        "L1",
      ],
    ]);
    const r2 = await importCatalog(ADMIN.userId, [fournisseurs, refs2], { replace: true, fileName: "maj" });
    expect(r2.pricesUpdated).toBe(1);
    expect((await offersOf(R1.org.id)).find((o) => o.id === o1.id)!.priceHt).toBe("4.500000");
  });

  it("compte limité à certains fournisseurs : seuls ceux cochés arrivent, les décochés partent (v0.230)", async () => {
    const { suppliers } = await listCatalogSuppliers(ADMIN.userId);
    const laiterie = suppliers.find((x) => x.name === "Laiterie Exemple")!;
    await expect(
      setOrganizationSuppliers(R1.userId, R2.org.id, { restricted: true, supplierIds: [] }),
    ).rejects.toBeInstanceOf(PlatformAccessError);
    expect((await suppliersOf(R2.org.id)).map((x) => x.name).sort()).toEqual([
      "Caviste Exemple",
      "Laiterie Exemple",
      "Primeur Exemple",
    ]);
    const r = await setOrganizationSuppliers(ADMIN.userId, R2.org.id, { restricted: true, supplierIds: [laiterie.id] });
    expect([r.assigned, r.suppliersRemoved]).toEqual([1, 2]);
    // Caviste (jamais utilisé) archivé ; Primeur garde sa fiche (prix négocié par R2).
    expect((await suppliersOf(R2.org.id)).map((x) => x.name).sort()).toEqual(["Laiterie Exemple", "Primeur Exemple"]);
    const list = await listOrganizationSuppliers(ADMIN.userId, R2.org.id);
    expect([list.restricted, [...list.assigned]]).toEqual([true, [laiterie.id]]);
    // Un nouveau fournisseur de la base ne lui arrive plus ; R1 (tous) le reçoit.
    await createCatalogSupplier(ADMIN.userId, { name: "Boulangerie Exemple" });
    expect((await suppliersOf(R2.org.id)).map((x) => x.name)).not.toContain("Boulangerie Exemple");
    expect((await suppliersOf(R1.org.id)).map((x) => x.name)).toContain("Boulangerie Exemple");
    // Retour à « tous » : il arrive.
    const back = await setOrganizationSuppliers(ADMIN.userId, R2.org.id, { restricted: false, supplierIds: [] });
    expect(back.suppliersAdded).toBeGreaterThanOrEqual(1);
    expect((await suppliersOf(R2.org.id)).map((x) => x.name)).toContain("Boulangerie Exemple");
  });
});
