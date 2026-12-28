import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { createSupplier, setSupplierArchived } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveStockSettings } from "@/lib/services/purchasing/stocks-niveaux";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { cancelOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { deleteDraftOrder, receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { orderEmailText } from "@/lib/services/purchasing/orders-envoi";
import {
  addGroupEstablishment,
  cancelOrderGroup,
  confirmOrderGroup,
  canOpenOrderGroup,
  createOrderGroup,
  getOrderGroup,
  groupEmailText,
  listOrderGroups,
  rescheduleOrderGroup,
  sendOrderGroup,
  setOrderGroupDate,
} from "@/lib/services/purchasing/order-groups";
import { prepareFromTemplate, runOrderTemplates, saveOrderTemplate } from "@/lib/services/purchasing/order-templates";
import { setSupplierCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { savePurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { convertItemToContentUnit } from "@/lib/services/purchasing/product-content-unit";
import { addDays } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° Achats, tour 3 : commandes groupées et récurrentes. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let e1: string, e2: string, e3: string, habituel: string, second: string, vin: string, savon: string;
const DAY = "2027-01-08";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe");
  const co = await createCompany(A.ctx, { legalName: "Groupe SAS" });
  const est = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  e1 = await est("Un");
  e2 = await est("Deux");
  e3 = await est("Trois");
  habituel = (await createSupplier(A.ctx, { name: "Habituel" })).id;
  second = (
    await createSupplier(A.ctx, {
      name: "Second",
      minOrderHt: "100",
      deliveryFeeMode: "fixed",
      deliveryFeeFixed: "10",
    })
  ).id;
  // Fiche au nom du fournisseur habituel, avec SA référence.
  vin = (
    await createProduct(A.ctx, {
      name: "Vin blanc",
      unit: "bouteille",
      category: "beverage",
      defaultSupplierId: habituel,
      supplierRef: "HAB-1",
      catalogPriceHt: "5",
    })
  ).id;
  savon = (
    await createProduct(A.ctx, {
      name: "Savon",
      unit: "pièce",
      category: "other",
      defaultSupplierId: second,
      catalogPriceHt: "2",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

const fill = (orderId: string, amount: string, itemId = vin) =>
  saveOrderDraft(A.ctx, orderId, { expectedDate: DAY, lines: [{ itemId, amount, unitPriceHt: "5" }] });

describe("Commande groupée", () => {
  let gid: string;
  const orderOf = async (e: string) =>
    (await getOrderGroup(A.ctx, gid)).orders.find((o) => o.establishment.id === e)!.order.id;

  it("minimum du fournisseur vérifié sur le total du groupe, avant le premier bon", async () => {
    gid = (
      await createOrderGroup(A.ctx, {
        supplierId: second,
        expectedDate: DAY,
        establishmentIds: [e1, e2],
        prefill: false,
      })
    ).id;
    await fill(await orderOf(e1), "6"); // 30 €
    await fill(await orderOf(e2), "10"); // 50 € : 80 € au total pour 100 € demandés
    await expect(sendOrderGroup(A.ctx, gid, DAY)).rejects.toThrow(/Franco non atteint.*commande groupée 80,00.*20,00/);
    const g = await getOrderGroup(A.ctx, gid);
    expect([g.franco!.ok, g.franco!.missing.toString()]).toEqual([false, "20"]);
    expect(g.group.status).toBe("draft");
    expect(g.orders.map((o) => [o.order.status, o.order.number])).toEqual([
      ["draft", null],
      ["draft", null],
    ]);
  });

  it("gérant d'un seul des établissements : son bon s'ouvre, la commande groupée non (aucun lien vers un refus)", async () => {
    const seul = { ...A.ctx, role: "manager" as const, establishmentIds: [e1] };
    expect(await canOpenOrderGroup(A.ctx, gid)).toBe(true);
    expect(await canOpenOrderGroup(seul, gid)).toBe(false);
    expect((await getOrder(seul, await orderOf(e1)))?.order.groupId).toBe(gid);
    await expect(getOrderGroup(seul, gid)).rejects.toThrow();
  });

  it("numéro client exigé et absent : rien ne part, l'établissement est nommé", async () => {
    await fill(await orderOf(e2), "14"); // 30 + 70 = 100 € : minimum atteint tout juste
    await savePurchaseControl(A.ctx, { establishmentId: e2, requireCustomerRef: "oui" } as never);
    await expect(sendOrderGroup(A.ctx, gid, DAY)).rejects.toThrow(/Numéro client manquant.*Deux/);
    expect((await getOrderGroup(A.ctx, gid)).orders.every((o) => o.order.status === "draft")).toBe(true);
  });

  it("e-mail : numéro client de chacun, référence du bon fournisseur, quantités accordées", async () => {
    await setSupplierCustomerRefs(A.ctx, second, [
      { establishmentId: e1, customerRef: "CLI-1" },
      { establishmentId: e2, customerRef: "CLI-2" },
    ]);
    // Le second fournisseur n'a pas de référence connue : celle de l'habituel ne doit jamais partir chez lui.
    expect((await getOrderGroup(A.ctx, gid)).items[0]!.supplierRef).toBeNull();
    await saveOffer(A.ctx, {
      itemId: vin,
      supplierId: second,
      supplierRef: "SEC-9",
      label: "Vin blanc 75 cl",
      priceHt: "5",
      contentQuantity: "1",
      contentUnit: "bouteille",
    } as never);
    await sendOrderGroup(A.ctx, gid, DAY);
    const g = await getOrderGroup(A.ctx, gid);
    expect(g.totals.totalHt.toFixed()).toBe("110.00"); // 30 + 70 + 10 de livraison
    const { body } = groupEmailText(g, "Groupe SAS");
    expect(body).toContain("Numéro client : CLI-1");
    expect(body).toContain("Numéro client : CLI-2");
    expect(body).toContain("- Vin blanc (réf. SEC-9) : 14 bouteilles");
    expect(body).toContain("Total par produit :\n- Vin blanc : 20 bouteilles");
    expect(body).not.toContain("HAB-1");
    const one = orderEmailText((await getOrder(A.ctx, g.orders[0]!.order.id))!, "Groupe SAS").body;
    expect(one).toContain("Notre numéro client : CLI-1");
    expect(one).toContain("(réf. SEC-9)");
  });

  it("colis de contenances différentes : total en unités, pas une somme de cartons", async () => {
    gid = (
      await createOrderGroup(A.ctx, {
        supplierId: second,
        expectedDate: DAY,
        establishmentIds: [e1, e2],
        prefill: false,
      })
    ).id;
    await fill(await orderOf(e1), "12");
    await fill(await orderOf(e2), "12");
    const pack = async (e: string, packs: string, size: string) =>
      db
        .update(schema.purchaseOrderLines)
        .set({ packs, packSize: size, packLabel: "Carton" })
        .where(eq(schema.purchaseOrderLines.orderId, await orderOf(e)));
    await pack(e1, "2", "6");
    await pack(e2, "2", "6");
    let [item] = (await getOrderGroup(A.ctx, gid)).items;
    expect([item!.packs?.toString(), item!.quantity.toString()]).toEqual(["4", "24"]);
    await pack(e2, "1", "12");
    [item] = (await getOrderGroup(A.ctx, gid)).items;
    expect([item!.packs, item!.quantity.toString()]).toEqual([null, "24"]);
  });

  it("établissement ajouté : prérempli, frais recalculés, un seul bon en double tap ; produit sans prix signalé", async () => {
    await db
      .update(schema.purchaseItems)
      .set({ catalogPriceDate: "2026-10-01" })
      .where(eq(schema.purchaseItems.id, savon));
    const inv = (await createInventory(A.ctx, { establishmentId: e3, countDate: "2026-12-01" })).id;
    await saveInventoryCounts(A.ctx, inv, [{ itemId: savon, quantity: "1" }]);
    await validateInventory(A.ctx, inv);
    await saveStockSettings(A.ctx, e3, [{ itemId: savon, targetStock: "5" }]);
    // Prix retiré depuis l'inventaire : le produit reste recommandé, sans prix.
    await db.update(schema.purchaseItems).set({ catalogPriceHt: null }).where(eq(schema.purchaseItems.id, savon));
    const r = await Promise.allSettled([addGroupEstablishment(A.ctx, gid, e3), addGroupEstablishment(A.ctx, gid, e3)]);
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    const g = await getOrderGroup(A.ctx, gid);
    const added = g.orders.filter((o) => o.establishment.id === e3);
    expect(added).toHaveLength(1);
    expect(added[0]!.lines.map((l) => [l.name, l.line.quantity])).toEqual([["Savon", "4.0000"]]);
    expect(added[0]!.order.comment).toMatch(/Prix inconnu, à saisir.*Savon/);
    expect(g.totals.feeHt.toFixed()).toBe("10.00");
  });
});

describe("Commande groupée, tour 12", () => {
  const NEXT = "2027-01-15";
  let gid: string;
  const ordersOf = async () => (await getOrderGroup(A.ctx, gid)).orders;

  it("la date change sur le groupe et sur tous ses bons, plus après l'envoi", async () => {
    gid = (
      await createOrderGroup(A.ctx, {
        supplierId: second,
        expectedDate: DAY,
        comment: "Merci de sonner",
        establishmentIds: [e1, e2],
        prefill: false,
      })
    ).id;
    await setOrderGroupDate(A.ctx, gid, NEXT);
    expect((await getOrderGroup(A.ctx, gid)).group.expectedDate).toBe(NEXT);
    expect((await ordersOf()).map((o) => o.order.expectedDate)).toEqual([NEXT, NEXT]);
    await expect(setOrderGroupDate(A.ctx, gid, "2027-02-31")).rejects.toThrow();
  });

  it("produit à 0 € signalé avant la validation", async () => {
    const [a, b] = await ordersOf();
    const line = (unitPriceHt: string) => [{ itemId: vin, amount: "20", unitPriceHt }];
    await saveOrderDraft(A.ctx, a!.order.id, { expectedDate: NEXT, comment: a!.order.comment, lines: line("0") });
    await saveOrderDraft(A.ctx, b!.order.id, {
      expectedDate: NEXT,
      comment: "Merci de sonner. Livrer par la cour",
      lines: line("6"),
    });
    expect((await getOrderGroup(A.ctx, gid)).unpriced).toEqual(["Vin blanc"]);
    // Prix connu sur un bon, inconnu sur l'autre : l'e-mail dit que le total ne compte pas tout (C03-360).
    expect(groupEmailText(await getOrderGroup(A.ctx, gid), "Groupe SAS").body).toContain(
      "hors 1 produit au prix à confirmer",
    );
    await saveOrderDraft(A.ctx, a!.order.id, { expectedDate: NEXT, comment: a!.order.comment, lines: line("6") });
    expect((await getOrderGroup(A.ctx, gid)).unpriced).toEqual([]);
  });

  it("e-mail : le commentaire d'un bon est transmis avec cet établissement, celui du groupe une seule fois", async () => {
    await expect(confirmOrderGroup(A.ctx, gid)).rejects.toThrow(/Validez d'abord/);
    await sendOrderGroup(A.ctx, gid, DAY);
    await expect(setOrderGroupDate(A.ctx, gid, DAY)).rejects.toThrow(/déjà envoyée/);
    const { body } = groupEmailText(await getOrderGroup(A.ctx, gid), "Groupe SAS");
    expect(body).toContain("Livrer par la cour");
    expect(body.match(/Merci de sonner/g)).toHaveLength(1);
    expect(body.indexOf("Livrer par la cour")).toBeGreaterThan(body.indexOf("Deux"));
  });

  it("confirmée en une fois ; un bon annulé sort du total, tous annulés = commande annulée", async () => {
    const row = async () => (await listOrderGroups(A.ctx, [e1, e2, e3])).find((r) => r.g.id === gid)!;
    expect(await confirmOrderGroup(A.ctx, gid)).toBe(2);
    expect((await ordersOf()).map((o) => o.order.status)).toEqual(["confirmed", "confirmed"]);
    await expect(confirmOrderGroup(A.ctx, gid)).rejects.toThrow(/Aucun bon/);
    const [a, b] = await ordersOf();
    await cancelOrder(A.ctx, a!.order.id, "Fermeture exceptionnelle");
    const fiche = await getOrderGroup(A.ctx, gid);
    expect([(await row()).orders, Number((await row()).totalHt), (await row()).status]).toEqual([
      1,
      Number(fiche.totals.totalHt.toFixed()),
      "confirmed",
    ]);
    await cancelOrder(A.ctx, b!.order.id, "Fermeture exceptionnelle");
    expect((await row()).status).toBe("cancelled");
    expect((await getOrderGroup(A.ctx, gid)).status).toBe("cancelled");
  });

  it("aucun produit dans aucun bon : « Vide » dans la liste, pas « 0,00 € » (C03-341)", async () => {
    const { id } = await createOrderGroup(A.ctx, { supplierId: second, expectedDate: DAY, establishmentIds: [e1, e2] });
    const vides = async () => (await listOrderGroups(A.ctx, [e1, e2, e3])).find((r) => r.g.id === id)!.empty;
    for (const o of (await getOrderGroup(A.ctx, id)).orders)
      await saveOrderDraft(A.ctx, o.order.id, { expectedDate: DAY, comment: null, lines: [] });
    expect(await vides()).toBe(true);
    expect((await listOrderGroups(A.ctx, [e1, e2, e3])).find((r) => r.g.id === gid)!.empty).toBe(false);
  });
});

describe("Commande groupée, envoi interrompu (tour 25)", () => {
  /** Trois établissements à 50 €, 10 € de livraison en tout ; le bon du premier est parti, puis l'envoi s'est arrêté. */
  const interrupted = async () => {
    const { id } = await createOrderGroup(A.ctx, {
      supplierId: second,
      expectedDate: DAY,
      establishmentIds: [e1, e2, e3],
      prefill: false,
    });
    const orders = (await getOrderGroup(A.ctx, id)).orders;
    for (const o of orders) await fill(o.order.id, "10");
    await sendOrder(A.ctx, orders[0]!.order.id, db, { fromGroup: true });
    return { id, orders };
  };

  it("les frais de la livraison unique ne sont pas comptés deux fois", async () => {
    const { id, orders } = await interrupted();
    await fill(orders[1]!.order.id, "20");
    expect((await getOrderGroup(A.ctx, id)).totals.feeHt.toFixed()).toBe("10.00");
    await deleteDraftOrder(A.ctx, orders[2]!.order.id);
    await sendOrderGroup(A.ctx, id, DAY);
    const g = await getOrderGroup(A.ctx, id);
    expect([g.status, g.orders.length, g.totals.feeHt.toFixed()]).toEqual(["sent", 2, "10.00"]);
  });

  it("annuler le reste garde le bon déjà envoyé : la commande n'est pas dite annulée, sa date ne change plus", async () => {
    const { id, orders } = await interrupted();
    await expect(setOrderGroupDate(A.ctx, id, "2027-01-20")).rejects.toThrow(/déjà envoyé/);
    expect(await cancelOrderGroup(A.ctx, id, DAY)).toBe(1);
    const g = await getOrderGroup(A.ctx, id);
    expect([g.status, g.group.number !== null, g.orders.map((o) => o.order.id)]).toEqual([
      "sent",
      true,
      [orders[0]!.order.id],
    ]);
  });
});

describe("Commande récurrente", () => {
  it("double tap sur « Préparer » : un seul brouillon", async () => {
    const { id } = await saveOrderTemplate(A.ctx, null, {
      establishmentId: e1,
      supplierId: habituel,
      name: "Cave du lundi",
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      lines: [{ itemId: vin, amount: "6" }],
    });
    const r = await Promise.all([prepareFromTemplate(A.ctx, id), prepareFromTemplate(A.ctx, id)]);
    expect(new Set(r.map((x) => x.id)).size).toBe(1);
    expect(r.filter((x) => x.created)).toHaveLength(1);
    // La note de relecture reste sur le brouillon, elle ne part pas chez le fournisseur.
    const o = (await getOrder(A.ctx, r[0]!.id))!;
    expect(o.order.comment).toMatch(/à relire/);
    expect(orderEmailText(o, "Groupe SAS").body).not.toMatch(/ALTAIR|à relire/);
  });

  it("préparation impossible : la personne est prévenue", async () => {
    await db.update(schema.orderTemplates).set({ lastPreparedOn: null });
    await db.delete(schema.purchaseOrders).where(eq(schema.purchaseOrders.supplierId, habituel));
    await setSupplierArchived(A.ctx, habituel, true);
    expect((await runOrderTemplates()).prepared).toBe(0);
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.kind, "commande_recurrente")));
    expect(notes.map((n) => [n.title, n.body])).toEqual([
      ["Commande récurrente non préparée : Cave du lundi", expect.stringMatching(/Fournisseur archivé/)],
    ]);
  });

  it("personne en congé : un autre responsable des achats est prévenu aussi (audit notifications, tour 21)", async () => {
    const r = await inviteMember(A.ctx, {
      name: "Rita Relais",
      email: "rita.relais@test.local",
      role: "manager",
      allEstablishments: true,
    });
    const rita = (await acceptInvite(r.token!, "UnTresBonMotDePasse-42", { ip: "203.0.113.62", userAgent: "vitest" }))
      .userId;
    const told = async () => {
      await db.delete(schema.notifications);
      await db.update(schema.orderTemplates).set({ lastPreparedOn: null });
      await runOrderTemplates();
      return (await db.select().from(schema.notifications).where(eq(schema.notifications.kind, "commande_recurrente")))
        .map((n) => n.userId)
        .sort();
    };
    expect(await told()).toEqual([A.userId]);
    const [emp] = await db
      .insert(schema.employees)
      .values({
        organizationId: A.org.id,
        establishmentId: e1,
        team: "Salle",
        registryNumber: 9001,
        firstName: "Chef",
        birthName: "Absent",
        lastName: "Absent",
        userId: A.userId,
      })
      .returning();
    await db.insert(schema.planningAbsences).values({
      organizationId: A.org.id,
      employeeId: emp!.id,
      date: new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(new Date()),
      kind: "conge_paye",
      createdBy: A.userId,
    });
    expect(await told()).toEqual([A.userId, rita].sort());
    // Le brouillon prêt à relire aussi, pas seulement l'échec.
    await setSupplierArchived(A.ctx, habituel, false);
    expect(await told()).toEqual([A.userId, rita].sort());
    const [n] = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, rita));
    expect(n!.title).toMatch(/prête à relire/);
  });
});

describe("Arrêt au milieu (tour 23)", () => {
  const piege = async (table: string, quand: string, corps: string, geste: () => Promise<void>) => {
    await pool.query(
      `CREATE FUNCTION essai_arret() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${corps} RETURN NEW; END $$`,
    );
    await pool.query(
      `CREATE TRIGGER essai_arret BEFORE ${quand} ON ${table} FOR EACH ROW EXECUTE FUNCTION essai_arret()`,
    );
    try {
      await geste();
    } finally {
      await pool.query(`DROP TRIGGER essai_arret ON ${table}; DROP FUNCTION essai_arret()`);
    }
  };

  it("commande groupée interrompue : aucun bon orphelin, aucun groupe incomplet (C12-085)", async () => {
    const compte = async () => [
      await db.$count(schema.purchaseOrders, eq(schema.purchaseOrders.supplierId, second)),
      await db.$count(schema.purchaseOrderGroups),
    ];
    const avant = await compte();
    await piege(
      "purchase_orders",
      "UPDATE",
      `IF NEW.establishment_id = '${e2}' THEN RAISE EXCEPTION 'arrêt simulé'; END IF;`,
      async () => {
        await expect(
          createOrderGroup(A.ctx, {
            supplierId: second,
            expectedDate: DAY,
            establishmentIds: [e1, e2],
            prefill: false,
          }),
        ).rejects.toThrow();
      },
    );
    expect(await compte()).toEqual(avant);
  });

  it("commande récurrente préparée mais alerte impossible : pas de « non préparée » (C12-087)", async () => {
    await setSupplierArchived(A.ctx, habituel, false);
    await db.delete(schema.purchaseOrders).where(eq(schema.purchaseOrders.supplierId, habituel));
    await db.update(schema.orderTemplates).set({ lastPreparedOn: null });
    await db.delete(schema.notifications);
    await piege(
      "notifications",
      "INSERT",
      "IF NEW.title LIKE 'Commande récurrente prête%' THEN RAISE EXCEPTION 'arrêt simulé'; END IF;",
      async () => {
        expect((await runOrderTemplates()).prepared).toBe(1);
      },
    );
    expect(await db.select().from(schema.notifications)).toEqual([]);
  });

  it("commande récurrente impossible et alerte en échec : refaite au passage suivant (C16-230)", async () => {
    await setSupplierArchived(A.ctx, habituel, true);
    await db.update(schema.orderTemplates).set({ lastPreparedOn: null });
    await db.delete(schema.notifications);
    await piege(
      "notifications",
      "INSERT",
      "IF NEW.title LIKE 'Commande récurrente non%' THEN RAISE EXCEPTION 'arrêt simulé'; END IF;",
      async () => {
        await runOrderTemplates();
      },
    );
    expect(await db.select().from(schema.notifications)).toEqual([]);
    await runOrderTemplates();
    const titles = (await db.select().from(schema.notifications)).map((n) => n.title);
    expect(titles.length).toBeGreaterThan(0);
    for (const t of titles) expect(t).toMatch(/^Commande récurrente non préparée/);
    await runOrderTemplates();
    expect(await db.select().from(schema.notifications)).toHaveLength(titles.length);
    await setSupplierArchived(A.ctx, habituel, false);
  });
});

describe("Commande groupée livrée un autre jour, produit passé au litre (CMD-331, CMD-332)", () => {
  it("les bons encore attendus changent de date ; un bon reçu garde ses fûts et compte en litres dans le total", async () => {
    const fut = (
      await createProduct(A.ctx, { name: "Fût blonde 30L", unit: "fût", category: "beverage", catalogPriceHt: "60" })
    ).id;
    await setSupplierCustomerRefs(A.ctx, habituel, [{ establishmentId: e2, customerRef: "HAB-CLI" }]);
    const day = addDays(todayParis(), 3);
    const { id } = await createOrderGroup(A.ctx, {
      supplierId: habituel,
      expectedDate: day,
      establishmentIds: [e1, e2, e3],
      prefill: false,
    });
    await expect(rescheduleOrderGroup(A.ctx, id, addDays(day, 1))).rejects.toThrow("Validez d'abord");
    for (const { order } of (await getOrderGroup(A.ctx, id)).orders)
      await saveOrderDraft(A.ctx, order.id, {
        expectedDate: day,
        lines: [{ itemId: fut, amount: "2", unitPriceHt: "60" }],
      });
    await sendOrderGroup(A.ctx, id, todayParis());
    const [first, second_, third] = (await getOrderGroup(A.ctx, id)).orders;
    await receiveOrder(A.ctx, first!.order.id, {
      receivedDate: todayParis(),
      lines: [{ lineId: first!.lines[0]!.line.id, receivedQuantity: "2", receivedUnitPriceHt: "60" }],
    } as never);
    await cancelOrder(A.ctx, third!.order.id, "fermeture");
    // C12-260 : ni « Envoyée » ni « Reçue », la fiche et la liste disent la même chose.
    expect((await getOrderGroup(A.ctx, id)).status).toBe("partial");
    expect((await listOrderGroups(A.ctx, [e1, e2, e3])).find((r) => r.g.id === id)!.status).toBe("partial");
    expect(await rescheduleOrderGroup(A.ctx, id, addDays(day, 1))).toBe(1);
    await expect(rescheduleOrderGroup(A.ctx, id, addDays(day, 1))).rejects.toThrow("déjà prévue");
    await convertItemToContentUnit(A.ctx, fut);
    const after = await getOrderGroup(A.ctx, id);
    expect(after.group.expectedDate).toBe(addDays(day, 1));
    expect(after.orders.map((o) => [o.order.id, o.order.expectedDate, o.lines[0]!.unit])).toEqual([
      [first!.order.id, day, "fût"],
      [second_!.order.id, addDays(day, 1), "L"],
    ]);
    expect(after.items.map((i) => `${i.quantity} ${i.unit}`)).toEqual(["120 L"]);
  });
});
