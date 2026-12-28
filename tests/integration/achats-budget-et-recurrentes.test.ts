import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  createOrder,
  rescheduleOrder,
  saveOrderDraft,
  sendOrder,
  sendOrRequestApproval,
} from "@/lib/services/purchasing/orders";
import {
  getOrderTemplate,
  listOrderTemplates,
  prepareFromTemplate,
  runOrderTemplates,
  saveOrderTemplate,
} from "@/lib/services/purchasing/order-templates";
import { createProduct, setProductArchived, updateProduct } from "@/lib/services/purchasing/products";
import { saveBudgets } from "@/lib/services/purchasing/purchase-budgets";
import { createSupplier, setSupplierArchived } from "@/lib/services/purchasing/purchases-fournisseurs";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

// Audit 360° Achats, tour 6 : budget de la semaine et commandes récurrentes. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let chef: AccessContext, est: string, sup: string, beurre: string;
const JOUR = "2027-01-08";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Budget");
  const chefId = await createUser({
    email: "chef-budget@test.local",
    displayName: "Chef Budget",
    password: "MotDePasseTest-123",
  });
  await db.insert(schema.memberships).values({ userId: chefId, organizationId: A.org.id, role: "chef" });
  chef = { userId: chefId, organizationId: A.org.id, role: "chef", establishmentIds: null };
  const co = await createCompany(A.ctx, { legalName: "Budget SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Un" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie", orderCutoff: "11:00", leadTimeDays: 1 } as never)).id;
  beurre = (await createProduct(A.ctx, { name: "Beurre", unit: "kg", category: "food", catalogPriceHt: "10" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Budget de la semaine", () => {
  it("deux commandes envoyées au même instant ne le dépassent pas à elles deux", async () => {
    await saveBudgets(A.ctx, est, { cuisine: "100" });
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const o = await createOrder(chef, {
        establishmentId: est,
        supplierId: sup,
        expectedDate: JOUR,
        costCenter: "cuisine",
      });
      await saveOrderDraft(chef, o.id, {
        expectedDate: JOUR,
        lines: [{ itemId: beurre, amount: "6", unitPriceHt: "10" }],
      });
      ids.push(o.id);
    }
    const r = await Promise.all(ids.map((id) => sendOrRequestApproval(chef, id)));
    expect(r.filter((x) => x.sent)).toHaveLength(1);
    expect(r.find((x) => !x.sent)).toMatchObject({ reason: expect.stringMatching(/dépassé de 20,00/) });
  });
});

describe("Commandes récurrentes", () => {
  const modele = (ctx: AccessContext, id: string | null = null) =>
    saveOrderTemplate(ctx, id, {
      establishmentId: est,
      supplierId: sup,
      name: "Beurre du jour",
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      lines: [{ itemId: beurre, amount: "2" }],
    });
  let id: string;

  it("préparée après l'heure limite : livraison suivante", async () => {
    id = (await modele(chef)).id;
    const livraison = async (now: string) => {
      const o = await prepareFromTemplate(chef, id, new Date(now));
      const [row] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, o.id));
      return row!.expectedDate;
    };
    expect(await livraison("2027-01-11T08:00:00Z")).toBe("2027-01-12"); // 9 h à Paris
    expect(await livraison("2027-01-11T14:00:00Z")).toBe("2027-01-13"); // 15 h
  });

  it("déjà commandée pour cette livraison : ni deuxième commande le jour coché suivant, ni après l'heure limite (C03-183, C03-184)", async () => {
    // Livraison le jeudi seulement ; préparation cochée tous les jours.
    const jeudi = (
      await createSupplier(A.ctx, {
        name: "Livreur du jeudi",
        orderCutoff: "11:00",
        leadTimeDays: 1,
        deliveryDays: [4],
      } as never)
    ).id;
    const t = await saveOrderTemplate(chef, null, {
      establishmentId: est,
      supplierId: jeudi,
      name: "Pour jeudi",
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      lines: [{ itemId: beurre, amount: "2" }],
    });
    await db.update(schema.orderTemplates).set({ active: false }).where(eq(schema.orderTemplates.id, id));
    const orders = () =>
      db
        .select({ id: schema.purchaseOrders.id, day: schema.purchaseOrders.expectedDate })
        .from(schema.purchaseOrders)
        .where(eq(schema.purchaseOrders.templateId, t.id));
    // Accès arrêté : aucun brouillon ne s'empile, il se prépare à la reprise (C16-161).
    await accesArrete(A.org.id, true);
    expect((await runOrderTemplates(new Date("2027-02-01T07:00:00Z"))).prepared).toBe(0);
    await accesArrete(A.org.id, false);
    expect((await runOrderTemplates(new Date("2027-02-01T07:00:00Z"))).prepared).toBe(1); // lundi
    const [first] = await orders();
    expect(first!.day).toBe("2027-02-04");
    await sendOrder(A.ctx, first!.id);
    for (const now of ["2027-02-02T07:00:00Z", "2027-02-03T07:00:00Z", "2027-02-03T14:00:00Z"])
      expect((await runOrderTemplates(new Date(now))).prepared).toBe(0);
    expect(await orders()).toHaveLength(1);
    // Le jour de la livraison, la suivante se prépare normalement.
    expect((await runOrderTemplates(new Date("2027-02-04T07:00:00Z"))).prepared).toBe(1);
    expect((await orders()).map((o) => o.day).sort()).toEqual(["2027-02-04", "2027-02-11"]);
    await db.update(schema.orderTemplates).set({ active: false }).where(eq(schema.orderTemplates.id, t.id));
    await db.update(schema.orderTemplates).set({ active: true }).where(eq(schema.orderTemplates.id, id));
  });

  it("jour de livraison changé : ni deuxième commande pour la même livraison, ni commande suivante oubliée (CMD-327)", async () => {
    await db.update(schema.orderTemplates).set({ active: false });
    const jeudi = (await createSupplier(A.ctx, { name: "Livreur décalé", leadTimeDays: 1, deliveryDays: [4] } as never))
      .id;
    const t = await saveOrderTemplate(chef, null, {
      establishmentId: est,
      supplierId: jeudi,
      name: "Décalée",
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      lines: [{ itemId: beurre, amount: "2" }],
    });
    const orders = () =>
      db
        .select({ id: schema.purchaseOrders.id, day: schema.purchaseOrders.expectedDate })
        .from(schema.purchaseOrders)
        .where(eq(schema.purchaseOrders.templateId, t.id));
    const pass = async (day: string) => (await runOrderTemplates(new Date(`${day}T07:00:00Z`))).prepared;
    expect(await pass("2027-03-01")).toBe(1);
    const [first] = await orders();
    expect(first!.day).toBe("2027-03-04");
    // Brouillon déplacé au vendredi avant l'envoi : le lendemain, la livraison du jeudi n'est pas préparée une deuxième fois.
    await saveOrderDraft(A.ctx, first!.id, {
      expectedDate: "2027-03-05",
      lines: [{ itemId: beurre, amount: "2", unitPriceHt: "10" }],
    });
    expect(await pass("2027-03-02")).toBe(0);
    // Partie, puis repoussée d'une semaine par le fournisseur : la commande de la semaine suivante se prépare quand même.
    await sendOrder(A.ctx, first!.id);
    await rescheduleOrder(A.ctx, first!.id, "2027-03-11");
    expect(await pass("2027-03-03")).toBe(0);
    expect(await pass("2027-03-04")).toBe(1);
    expect((await orders()).map((o) => o.day)).toEqual(["2027-03-11", "2027-03-11"]);
    await db.update(schema.orderTemplates).set({ active: false }).where(eq(schema.orderTemplates.id, t.id));
    await db.update(schema.orderTemplates).set({ active: true }).where(eq(schema.orderTemplates.id, id));
  });

  it("créateur parti : les responsables sont prévenus, et l'enregistrer à nouveau la relance", async () => {
    await db.update(schema.orderTemplates).set({ lastPreparedOn: null });
    await db.delete(schema.memberships).where(eq(schema.memberships.userId, chef.userId));
    expect((await runOrderTemplates()).prepared).toBe(0);
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.kind, "commande_recurrente")));
    expect(notes.map((n) => n.title)).toEqual(["Commande récurrente non préparée : Beurre du jour"]);
    await modele(A.ctx, id);
    await db.update(schema.orderTemplates).set({ lastPreparedOn: null });
    expect((await runOrderTemplates()).prepared).toBe(1);
  });
});

describe("Produit ou fournisseur archivé depuis (appli Commande, tour 49)", () => {
  it("la liste le dit, le modèle s'enregistre encore, un produit archivé ne s'ajoute pas", async () => {
    const product = async (name: string) =>
      (await createProduct(A.ctx, { name, unit: "kg", category: "food", catalogPriceHt: "3" })).id;
    const four = (await createSupplier(A.ctx, { name: "Primeur" })).id;
    const poire = await product("Poire");
    const kiwi = await product("Kiwi");
    const input = {
      establishmentId: est,
      supplierId: four,
      name: "Fruits",
      weekdays: [],
      lines: [
        { itemId: beurre, amount: "1" },
        { itemId: poire, amount: "2" },
      ],
    };
    const { id } = await saveOrderTemplate(A.ctx, null, input);
    const row = async () => (await listOrderTemplates(A.ctx, [est])).find((t) => t.id === id);
    expect(await row()).toMatchObject({ archivedCount: 0, supplierArchived: false });
    await setProductArchived(A.ctx, poire, true);
    await setProductArchived(A.ctx, kiwi, true);
    expect(await row()).toMatchObject({ lineCount: 2, archivedCount: 1 });
    expect((await getOrderTemplate(A.ctx, id))!.lines[1]).toMatchObject({ name: "Poire", archived: true });
    await saveOrderTemplate(A.ctx, id, { ...input, name: "Fruits du lundi" });
    expect((await getOrderTemplate(A.ctx, id))!.lines).toHaveLength(2);
    const kiwis = { ...input, lines: [...input.lines, { itemId: kiwi, amount: "1" }] };
    await expect(saveOrderTemplate(A.ctx, id, kiwis)).rejects.toThrow(/archivé/);
    await expect(saveOrderTemplate(A.ctx, null, input)).rejects.toThrow(/archivé/);
    await setSupplierArchived(A.ctx, four, true);
    expect(await row()).toMatchObject({ supplierArchived: true });
    await expect(saveOrderTemplate(A.ctx, id, input)).rejects.toThrow(/Primeur est archivé/);
  });
});

describe("Colis changé sur la fiche (appli Commande, tour 58)", () => {
  it("3 bouteilles restent 3 bouteilles : un carton de 6, jamais 3 cartons", async () => {
    const fiche = {
      name: "Sirop de menthe",
      unit: "bouteille" as const,
      category: "beverage" as const,
      catalogPriceHt: "3",
    };
    const sirop = (await createProduct(A.ctx, fiche)).id;
    const line = { itemId: sirop, amount: "3", pack: "bouteille|1" };
    const input = { establishmentId: est, supplierId: sup, name: "Bar", weekdays: [], lines: [line] };
    const { id } = await saveOrderTemplate(A.ctx, null, input);
    const amount = async () => (await getOrderTemplate(A.ctx, id))!.lines[0]!.amount;
    await updateProduct(A.ctx, sirop, { ...fiche, packSize: "6", packLabel: "Carton" });
    expect(await amount()).toBe("1.0000");
    // Page du modèle restée ouverte : elle montrait encore des bouteilles.
    await expect(saveOrderTemplate(A.ctx, id, input)).rejects.toThrow(/Le colis de « Sirop de menthe » a changé/);
    await updateProduct(A.ctx, sirop, { ...fiche, packSize: "12", packLabel: "Carton" });
    expect(await amount()).toBe("1.0000");
    await updateProduct(A.ctx, sirop, { ...fiche, name: "Sirop de menthe", packSize: "", packLabel: "" });
    expect(await amount()).toBe("12.0000");
    // Colis lu dans le nouveau nom : même règle.
    await updateProduct(A.ctx, sirop, { ...fiche, name: "Sirop de menthe 6x70cl", packSize: "", packLabel: "" });
    expect(await amount()).toBe("2.0000");
  });
});

describe("Fiche produit restée ouverte pendant une mercuriale (appli Commande, tour 63)", () => {
  it("la zone corrigée est enregistrée, le nouveau prix reste et n'est pas daté d'aujourd'hui", async () => {
    const fiche = { name: "Farine", unit: "kg" as const, category: "food" as const, catalogPriceHt: "1" };
    const id = (await createProduct(A.ctx, fiche)).id;
    const prix = { catalogPriceHt: "1.250000", catalogPriceDate: "2026-11-02", supplierRef: "F-12" };
    await db.update(schema.purchaseItems).set(prix).where(eq(schema.purchaseItems.id, id));
    // La page montrait encore 1 € et aucune référence ; seule la zone a été changée.
    const row = await updateProduct(
      A.ctx,
      id,
      { ...fiche, supplierRef: "", storageZone: "Réserve" },
      undefined,
      "kg",
      new Set(["name", "category", "supplierRef", "catalogPriceHt"]),
    );
    expect(row).toMatchObject({ ...prix, storageZone: "Réserve" });
    // Prix vraiment tapé : il remplace.
    const tape = await updateProduct(
      A.ctx,
      id,
      { ...fiche, catalogPriceHt: "1,4" },
      undefined,
      "kg",
      new Set(["name"]),
    );
    expect(Number(tape.catalogPriceHt)).toBe(1.4);
  });
});
