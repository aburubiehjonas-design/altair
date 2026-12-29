import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct, setProductArchived } from "@/lib/services/purchasing/products";
import {
  approveOrder,
  cancelOrder,
  createOrder,
  rejectOrder,
  saveOrderDraft,
  sendOrRequestApproval,
  sendOrder,
} from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { deleteDraftOrder, receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { saveBudgets } from "@/lib/services/purchasing/purchase-budgets";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { runDeliveryAlerts } from "@/lib/services/purchasing/delivery-alerts";
import {
  ExpressCountError,
  expressCountSheet,
  expressDoneThisWeek,
  saveExpressCount,
} from "@/lib/services/purchasing/express-count";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

// Lot 3 de l'audit Achats (A-19, A-21). Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let chef: AccessContext, est: string, sup: string, beurre: string, vin: string;

const kinds = async (userId: string) =>
  (
    await db
      .select({ kind: schema.notifications.kind, title: schema.notifications.title })
      .from(schema.notifications)
      .where(eq(schema.notifications.userId, userId))
  ).map((n) => n.kind);

async function sent(expectedDate: string) {
  const o = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate });
  await saveOrderDraft(A.ctx, o.id, { expectedDate, lines: [{ itemId: beurre, amount: "2", unitPriceHt: "10" }] });
  await sendOrder(A.ctx, o.id);
  return o.id;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lot3");
  B = await makeTenant("Voisin3");
  const chefId = await createUser({
    email: "chef-lot3@test.local",
    displayName: "Chef Lot",
    password: "MotDePasseTest-123",
  });
  await db.insert(schema.memberships).values({ userId: chefId, organizationId: A.org.id, role: "chef" });
  chef = { userId: chefId, organizationId: A.org.id, role: "chef", establishmentIds: null };
  const co = await createCompany(A.ctx, { legalName: "Lot3 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Lot3 Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie Test", email: "cde@cremerie.example" })).id;
  beurre = (
    await createProduct(A.ctx, {
      name: "Beurre",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "10",
    })
  ).id;
  vin = (
    await createProduct(A.ctx, {
      name: "Vin rouge",
      unit: "bouteille",
      category: "beverage",
      family: "Boissons",
      defaultSupplierId: sup,
      catalogPriceHt: "8",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Notifications de livraison", () => {
  it("rien avant 7 h ; puis une fois « aujourd'hui », une fois « en retard » le lendemain", async () => {
    const id = await sent("2026-12-21");
    const early = await runDeliveryAlerts(new Date("2026-12-21T05:30:00Z")); // 6 h 30 à Paris
    expect(early).toEqual({ due: 0, late: 0 });
    expect(await runDeliveryAlerts(new Date("2026-12-21T07:00:00Z"))).toEqual({ due: 1, late: 0 });
    expect(await runDeliveryAlerts(new Date("2026-12-21T09:00:00Z"))).toEqual({ due: 0, late: 0 });
    // Le chef gère les achats : il est prévenu ; le propriétaire aussi.
    expect(await kinds(chef.userId)).toContain("livraison_du_jour");
    expect(await runDeliveryAlerts(new Date("2026-12-22T07:00:00Z"))).toEqual({ due: 0, late: 1 });
    expect(await runDeliveryAlerts(new Date("2026-12-22T10:00:00Z"))).toEqual({ due: 0, late: 0 });
    const [o] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, id));
    expect(o!.deliveryDueAlertAt).not.toBeNull();
    expect(o!.deliveryLateAlertAt).not.toBeNull();
    const n = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.kind, "livraison_en_retard")));
    expect(n[0]!.title).toBe("Livraison en retard à Lot3 Paris : Crèmerie Test");
    expect(n[0]!.href).toBe(`/achats/commandes/${id}`);
  });

  it("société suspendue : la livraison n'est pas notée comme annoncée, elle l'est à la réouverture (C16-126)", async () => {
    const id = await sent("2026-12-21");
    const pause = (suspendedAt: Date | null) =>
      db.update(schema.organizations).set({ suspendedAt }).where(eq(schema.organizations.id, chef.organizationId));
    await pause(new Date());
    expect(await runDeliveryAlerts(new Date("2026-12-22T07:00:00Z"))).toEqual({ due: 0, late: 0 });
    await pause(null);
    expect(await runDeliveryAlerts(new Date("2026-12-22T08:00:00Z"))).toEqual({ due: 0, late: 1 });
    await db.update(schema.purchaseOrders).set({ status: "received" }).where(eq(schema.purchaseOrders.id, id));
  });

  it("sujet coupé par tous : la livraison en retard reste à annoncer (C16-192)", async () => {
    const id = await sent("2026-12-21");
    const cut = async (enabled: boolean) => {
      for (const c of [A.ctx, chef])
        for (const channel of ["in_app", "email", "push"] as const)
          await setPreference(c, { category: "achats", channel, enabled });
    };
    await cut(false);
    // C16-208 : ni une ligne d'historique de plus à chaque passe.
    const lines = () => db.$count(schema.notificationDeliveries);
    const before = await lines();
    expect(await runDeliveryAlerts(new Date("2026-12-22T07:00:00Z"))).toEqual({ due: 0, late: 0 });
    expect(await lines()).toBe(before);
    await cut(true);
    expect(await runDeliveryAlerts(new Date("2026-12-22T08:00:00Z"))).toEqual({ due: 0, late: 1 });
    await db.update(schema.purchaseOrders).set({ status: "received" }).where(eq(schema.purchaseOrders.id, id));
  });

  it("une vieille commande (plus de 3 jours) ne déclenche rien ; une commande reçue non plus", async () => {
    await sent("2026-12-10");
    expect(await runDeliveryAlerts(new Date("2026-12-23T08:00:00Z"))).toEqual({ due: 0, late: 0 });
  });
});

describe("Commandes à valider", () => {
  it("le chef dépasse le budget : la direction est prévenue, puis le chef apprend la décision", async () => {
    await saveBudgets(A.ctx, est, { bar: "10" });
    const o = await createOrder(chef, { establishmentId: est, supplierId: sup, expectedDate: "2026-12-28" });
    await saveOrderDraft(chef, o.id, {
      expectedDate: "2026-12-28",
      lines: [{ itemId: vin, amount: "12", unitPriceHt: "8" }],
    });
    // C16-214 : l'alerte ne peut pas partir, la commande n'attend pas en silence.
    await db.execute(
      sql`alter table notifications add constraint panne_test check (kind <> 'commande_a_valider') not valid`,
    );
    try {
      await expect(sendOrRequestApproval(chef, o.id)).rejects.toThrow();
    } finally {
      await db.execute(sql`alter table notifications drop constraint panne_test`);
    }
    expect(await sendOrRequestApproval(chef, o.id)).toMatchObject({ sent: false });
    expect(await kinds(A.userId)).toContain("commande_a_valider");
    expect(await kinds(chef.userId)).not.toContain("commande_a_valider");
    await rejectOrder(A.ctx, o.id, "Trop de vin cette semaine");
    expect(await kinds(chef.userId)).toContain("commande_refusee");
    const unread = async () =>
      (
        await db
          .select()
          .from(schema.notifications)
          .where(and(eq(schema.notifications.kind, "commande_a_valider"), isNull(schema.notifications.readAt)))
      ).length;
    expect(await unread()).toBe(0);
    // C16-259 : le refus reste à lire tant que la commande n'est pas corrigée, plus après.
    const chefUnread = async () => {
      await settleSolvedAlerts();
      return (
        await db
          .select({ kind: schema.notifications.kind })
          .from(schema.notifications)
          .where(and(eq(schema.notifications.userId, chef.userId), isNull(schema.notifications.readAt)))
      )
        .map((n) => n.kind)
        .filter((k) => /^commande_/.test(k));
    };
    expect(await chefUnread()).toEqual(["commande_refusee"]);
    // Renvoyée aussitôt, même montant : une vraie nouvelle demande, pas un doublon.
    expect(await sendOrRequestApproval(chef, o.id)).toMatchObject({ sent: false });
    expect(await unread()).toBe(1);
    expect(await chefUnread()).toEqual([]);
    await approveOrder(A.ctx, o.id);
    expect(await unread()).toBe(0);
    expect(await kinds(chef.userId)).toContain("commande_validee");
    expect(await chefUnread()).toEqual(["commande_validee"]);
    await db.update(schema.purchaseOrders).set({ status: "received" }).where(eq(schema.purchaseOrders.id, o.id));
    expect(await chefUnread()).toEqual([]);
  });

  it("commande refusée puis supprimée : le refus ne mène plus à une page introuvable (C16-259)", async () => {
    const o = await createOrder(chef, { establishmentId: est, supplierId: sup, expectedDate: "2026-12-29" });
    await saveOrderDraft(chef, o.id, {
      expectedDate: "2026-12-29",
      lines: [{ itemId: vin, amount: "20", unitPriceHt: "8" }],
    });
    expect(await sendOrRequestApproval(chef, o.id)).toMatchObject({ sent: false });
    await rejectOrder(A.ctx, o.id, "Pas avant janvier");
    const left = () =>
      db.$count(
        schema.notifications,
        and(eq(schema.notifications.kind, "commande_refusee"), isNull(schema.notifications.readAt)),
      );
    await settleSolvedAlerts();
    expect(await left()).toBe(1);
    await deleteDraftOrder(chef, o.id);
    await settleSolvedAlerts();
    expect(await left()).toBe(0);
  });

  it("partie du restaurant avant la réponse : elle ne reçoit plus rien de ce restaurant (C07-229)", async () => {
    const o = await createOrder(chef, { establishmentId: est, supplierId: sup, expectedDate: "2099-01-06" });
    await saveOrderDraft(chef, o.id, {
      expectedDate: "2099-01-06",
      lines: [{ itemId: vin, amount: "30", unitPriceHt: "8" }],
    });
    expect(await sendOrRequestApproval(chef, o.id)).toMatchObject({ sent: false });
    const mine = eq(schema.memberships.userId, chef.userId);
    const [avant] = await db.select().from(schema.memberships).where(mine);
    await db.delete(schema.notifications);
    await db.update(schema.memberships).set({ allEstablishments: false }).where(mine);
    await db.delete(schema.membershipEstablishments).where(eq(schema.membershipEstablishments.membershipId, avant!.id));
    await rejectOrder(A.ctx, o.id, "Autre fournisseur");
    await db.update(schema.memberships).set({ allEstablishments: avant!.allEstablishments }).where(mine);
    expect(await db.$count(schema.notifications, eq(schema.notifications.kind, "commande_refusee"))).toBe(0);
  });
});

describe("Commande annulée par un collègue (C16-260)", () => {
  const N = schema.notifications;
  const told = async () =>
    db.select({ title: N.title, body: N.body, href: N.href }).from(N).where(eq(N.kind, "commande_annulee"));
  const pending = async (expectedDate: string, amount: string) => {
    const o = await createOrder(chef, { establishmentId: est, supplierId: sup, expectedDate });
    await saveOrderDraft(chef, o.id, { expectedDate, lines: [{ itemId: vin, amount, unitPriceHt: "8" }] });
    expect(await sendOrRequestApproval(chef, o.id)).toMatchObject({ sent: false });
    return o.id;
  };

  it("en attente de validation : la personne qui la demandait l'apprend, supprimée comme annulée", async () => {
    await db.delete(N);
    const a = await pending("2099-01-04", "30");
    await cancelOrder(A.ctx, a, "Fournisseur en congé");
    expect(await told()).toEqual([
      {
        title: expect.stringMatching(/^Commande .+ annulée$/),
        body: "Motif : Fournisseur en congé",
        href: `/achats/commandes/${a}`,
      },
    ]);
    await db.delete(N);
    await deleteDraftOrder(A.ctx, await pending("2099-01-05", "31"));
    expect(await told()).toEqual([
      expect.objectContaining({
        body: "Elle a été supprimée avant d'être validée.",
        href: expect.stringMatching(/^\/achats\/commandes(\?|$)/),
      }),
    ]);
  });

  it("déjà chez le fournisseur : prévenue si la livraison est à venir, jamais pour un rangement ni pour soi-même", async () => {
    const P = schema.purchaseOrders;
    const day = async (id: string, expectedDate: string, createdBy: string) =>
      db.update(P).set({ expectedDate, createdBy }).where(eq(P.id, id));
    const [soon, past, own] = [await sent("2026-12-10"), await sent("2026-12-10"), await sent("2026-12-10")];
    await day(soon, "2099-01-04", chef.userId);
    await day(past, "2026-01-04", chef.userId);
    await day(own, "2099-01-04", A.userId);
    await db.delete(N);
    for (const id of [soon, past, own]) await cancelOrder(A.ctx, id, "Menu changé");
    expect((await told()).map((n) => n.href)).toEqual([`/achats/commandes/${soon}`]);
  });
});

describe("Inventaire express de la semaine", () => {
  const NOW = new Date("2026-12-23T10:00:00Z");
  beforeAll(async () => {
    const id = await sent("2026-12-17");
    const o = (await getOrder(A.ctx, id))!;
    await receiveOrder(A.ctx, id, {
      receivedDate: "2026-12-17",
      lines: [{ lineId: o.lines[0]!.line.id, receivedQuantity: "2", receivedUnitPriceHt: "10" }],
    });
  });
  it("feuille : produits chiffrés seulement, les plus lourds d'abord ; refusé à une autre organisation", async () => {
    const sheet = await expressCountSheet(A.ctx, est, undefined, NOW);
    expect(sheet.items.length).toBeGreaterThan(0);
    expect(sheet.items.length).toBeLessThanOrEqual(20);
    expect(sheet.thisWeek).toBeNull();
    await expect(expressCountSheet(B.ctx, est)).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("enregistre les écarts sans toucher au stock, une fois par semaine visible", async () => {
    const sheet = await expressCountSheet(A.ctx, est, undefined, NOW);
    const first = sheet.items[0]!;
    await expect(
      saveExpressCount(A.ctx, est, [{ itemId: first.itemId, quantity: "" }], undefined, NOW),
    ).rejects.toBeInstanceOf(ExpressCountError);
    await expect(
      saveExpressCount(A.ctx, est, [{ itemId: "00000000-0000-4000-8000-000000000000", quantity: "1" }], undefined, NOW),
    ).rejects.toBeInstanceOf(ExpressCountError);
    await expect(
      saveExpressCount(A.ctx, est, [{ itemId: first.itemId, quantity: "abc" }], undefined, NOW),
    ).rejects.toThrow(/quantité invalide/);
    const invBefore = await db.select().from(schema.inventories);
    const row = await saveExpressCount(A.ctx, est, [{ itemId: first.itemId, quantity: "1,5" }], undefined, NOW);
    expect(row.lines[0]).toMatchObject({ itemId: first.itemId, counted: "1.5" });
    expect(await db.select().from(schema.inventories)).toEqual(invBefore);
    expect(await expressDoneThisWeek(A.ctx, est, undefined, NOW)).toBe(true);
    expect(await expressDoneThisWeek(A.ctx, est, undefined, new Date("2026-12-28T10:00:00Z"))).toBe(false);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "express_count.create"));
    expect(audit).toHaveLength(1);
    // C11-173 : dimanche 27 après la fermeture, à 0 h 40, c'est encore la semaine du 21.
    const nuit = new Date("2026-12-27T23:40:00Z");
    const tard = await saveExpressCount(A.ctx, est, [{ itemId: first.itemId, quantity: "2" }], undefined, nuit);
    expect(tard.countDate).toBe("2026-12-27");
    expect(await expressDoneThisWeek(A.ctx, est, undefined, new Date("2026-12-28T09:00:00Z"))).toBe(false);
  });

  it("un produit sorti de la feuille pendant le comptage reste accepté ; une unité changée est refusée", async () => {
    const id = (await expressCountSheet(A.ctx, est, undefined, NOW)).items[0]!.itemId;
    const count = (unit: string) => saveExpressCount(A.ctx, est, [{ itemId: id, quantity: "1", unit }], undefined, NOW);
    await setProductArchived(A.ctx, id, true);
    expect((await expressCountSheet(A.ctx, est, undefined, NOW)).items.some((i) => i.itemId === id)).toBe(false);
    expect((await count("kg")).lines[0]).toMatchObject({ itemId: id, counted: "1" });
    await expect(count("pièce")).rejects.toThrow(/se compte maintenant en kg, plus en pièce/);
    await setProductArchived(A.ctx, id, false);
  });
});
