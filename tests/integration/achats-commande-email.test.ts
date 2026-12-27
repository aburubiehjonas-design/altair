import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { submitCart } from "@/lib/services/purchasing/order-catalog";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { emailOrderToSupplier } from "@/lib/services/purchasing/orders-envoi";
import { orderMailStates, ordersToTransmit } from "@/lib/services/purchasing/order-mail";
import { PLATFORM_FALLBACK_NEW_PER_HOUR, enqueueMailId, teamMailConfig } from "@/lib/services/core/mail";
import { tellUndelivered } from "@/lib/services/core/mail-retours";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { makeTenant, resetTestDatabase } from "./helpers";

// Lot 1 de l'audit Achats du 18/12/2026 (v0.587) : le fournisseur reçoit vraiment la commande (AC-01 à AC-03).
// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, withMail: string, noMail: string, broken: string, tomate: string, pain: string, sel: string;

const load = (id: string) =>
  db
    .select()
    .from(schema.purchaseOrders)
    .where(eq(schema.purchaseOrders.id, id))
    .then((r) => r[0]!);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Envoi");
  // Boîte Gmail du restaurant reliée : les e-mails partent de sa boîte (pas de quota ALTAIR).
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "cuisine@bistrot.example", senderName: "Bistrot", appUrl: "https://altair.example" },
  });
  const co = await createCompany(A.ctx, { legalName: "Envoi SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Envoi" })).id;
  const days = [1, 2, 3, 4, 5, 6, 7];
  withMail = (
    await createSupplier(A.ctx, { name: "Primeur Mail", email: "commandes@primeur.example", deliveryDays: days })
  ).id;
  noMail = (await createSupplier(A.ctx, { name: "Boulanger Sans Mail", phone: "01 23 45 67 89", deliveryDays: days }))
    .id;
  broken = (await createSupplier(A.ctx, { name: "Épicier Panne", email: "cde@epicier.example", deliveryDays: days }))
    .id;
  tomate = (await createProduct(A.ctx, { name: "Tomate", unit: "kg", category: "food" })).id;
  pain = (await createProduct(A.ctx, { name: "Pain", unit: "pièce", category: "food" })).id;
  sel = (await createProduct(A.ctx, { name: "Sel", unit: "kg", category: "food" })).id;
  for (const [itemId, supplierId] of [
    [tomate, withMail],
    [pain, noMail],
    [sel, broken],
  ] as const)
    await saveOffer(A.ctx, {
      itemId,
      supplierId,
      priceHt: "2",
      contentQuantity: "1",
      contentUnit: itemId === pain ? "pièce" : "kg",
      priceMode: "unite",
    });
});
afterAll(async () => {
  await db.execute(sql`DROP TRIGGER IF EXISTS test_panne_envoi ON purchase_orders`);
  await db.execute(sql`DROP FUNCTION IF EXISTS test_panne_envoi()`);
  await pool.end();
});

describe("Commande : ce que le fournisseur a vraiment reçu (AC-01, AC-02)", () => {
  it("e-mail mis en file : ids gardés, « en cours » puis « parti » ou « non parti » selon la file", async () => {
    const o = (await createOrder(A.ctx, { establishmentId: est, supplierId: withMail, expectedDate: "2030-01-10" })).id;
    await saveOrderDraft(A.ctx, o, {
      expectedDate: "2030-01-10",
      lines: [{ itemId: tomate, amount: "3", unitPriceHt: "2" }],
    });
    await sendOrder(A.ctx, o);
    const r = await emailOrderToSupplier(A.ctx, o, "Envoi");
    expect(r.emailed).toBe(true);
    const po = await load(o);
    expect(po.emailOutboxIds).toHaveLength(1);
    const st = async () => (await orderMailStates(A.ctx, [po])).get(o);
    expect((await st())?.kind).toBe("en_cours");
    await db
      .update(schema.emailOutbox)
      .set({ status: "echec", lastError: "550 boîte inconnue" })
      .where(inArray(schema.emailOutbox.id, po.emailOutboxIds!));
    expect(await st()).toMatchObject({ kind: "echec", error: "550 boîte inconnue" });
    expect((await ordersToTransmit(A.ctx, [est])).map((t) => t.id)).toContain(o);
    await db
      .update(schema.emailOutbox)
      .set({ status: "envoye", sentAt: new Date() })
      .where(inArray(schema.emailOutbox.id, po.emailOutboxIds!));
    expect((await st())?.kind).toBe("parti");
    expect((await ordersToTransmit(A.ctx, [est])).map((t) => t.id)).not.toContain(o);
  });

  it("bon refusé par toutes les boîtes du fournisseur : l'acheteur est prévenu, réglé dès qu'il est renvoyé (C16-253)", async () => {
    const N = schema.notifications,
      O = schema.emailOutbox;
    const bell = () =>
      db
        .select()
        .from(N)
        .where(and(eq(N.organizationId, A.org.id), eq(N.kind, "commande_non_remise")));
    const emails = (orderEmail: string | null) =>
      db.update(schema.suppliers).set({ orderEmail, phone: "01 02 03 04 05" }).where(eq(schema.suppliers.id, withMail));
    const refuse = async (id: string) => {
      const [m] = await db.update(O).set({ status: "echec", lastError: "Refusé." }).where(eq(O.id, id)).returning();
      const mail = { id, org: A.org.id, kind: m!.kind, to: m!.toEmail, request: null };
      await db.transaction((tx) => tellUndelivered(tx, mail, "Cette adresse est refusée."));
    };
    const order = async () => {
      const o = (await createOrder(A.ctx, { establishmentId: est, supplierId: withMail, expectedDate: "2030-01-11" }))
        .id;
      await saveOrderDraft(A.ctx, o, {
        expectedDate: "2030-01-11",
        lines: [{ itemId: tomate, amount: "2", unitPriceHt: "2" }],
      });
      await sendOrder(A.ctx, o);
      await emailOrderToSupplier(A.ctx, o, "Envoi");
      return o;
    };
    await emails("un@primeur.example, deux@primeur.example");
    const o = await order();
    const [un, deux] = (await load(o)).emailOutboxIds!;
    // L'autre boîte est encore en file : rien à dire.
    await refuse(un!);
    expect(await bell()).toHaveLength(0);
    await refuse(deux!);
    const [alert, ...rest] = await bell();
    expect(rest).toHaveLength(0);
    expect(alert).toMatchObject({
      userId: A.userId,
      title: `Commande ${(await load(o)).number} non remise à Primeur Mail`,
      body: "Livraison prévue le 11/01/2030. Cette adresse est refusée. Appelez le fournisseur au 01 02 03 04 05, puis corrigez son e-mail.",
      readAt: null,
    });
    expect(alert!.href).toContain(`/achats/commandes/${o}`);
    await settleSolvedAlerts();
    expect((await bell())[0]!.readAt).toBeNull();

    // Renvoyée à la bonne adresse : l'alerte s'éteint seule.
    await emails("trois@primeur.example");
    await emailOrderToSupplier(A.ctx, o, "Envoi");
    await settleSolvedAlerts();
    expect((await bell())[0]!.readAt).not.toBeNull();

    // Confirmée au téléphone avant l'avis de refus : plus rien à annoncer.
    const p = await order();
    await db.update(schema.purchaseOrders).set({ status: "confirmed" }).where(eq(schema.purchaseOrders.id, p));
    await refuse((await load(p)).emailOutboxIds![0]!);
    expect(await bell()).toHaveLength(1);
    await emails(null);
  });

  it("fournisseur sans e-mail : « à transmettre » avec son téléphone, jamais « parti »", async () => {
    const o = (await createOrder(A.ctx, { establishmentId: est, supplierId: noMail, expectedDate: "2030-01-10" })).id;
    await saveOrderDraft(A.ctx, o, {
      expectedDate: "2030-01-10",
      lines: [{ itemId: pain, amount: "10", unitPriceHt: "2" }],
    });
    await sendOrder(A.ctx, o);
    expect(await emailOrderToSupplier(A.ctx, o, "Envoi")).toEqual({ emailed: false, reason: "sans_adresse" });
    expect((await orderMailStates(A.ctx, [await load(o)])).get(o)?.kind).toBe("a_transmettre");
    const t = (await ordersToTransmit(A.ctx, [est])).find((x) => x.id === o);
    expect(t).toMatchObject({ supplierName: "Boulanger Sans Mail", supplierPhone: "+33123456789" });
  });

  it("boîte ALTAIR au bout de sa limite : « limite d'envoi », pas « adresse invalide »", async () => {
    const N = await makeTenant("Quota");
    const P = await makeTenant("Plateforme");
    await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, P.org.id));
    await db.insert(schema.integrationConnections).values({
      organizationId: P.org.id,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "envoi@altair.example", senderName: "ALTAIR", appUrl: "https://altair.example" },
    });
    await db
      .insert(schema.platformSettings)
      .values({ id: 1, mailOrganizationId: P.org.id })
      .onConflictDoUpdate({ target: schema.platformSettings.id, set: { mailOrganizationId: P.org.id } });
    const cfg = (await teamMailConfig(N.org.id))!;
    expect(cfg.via).toBe("plateforme");
    for (let i = 0; i < PLATFORM_FALLBACK_NEW_PER_HOUR; i++)
      await enqueueMailId(db, N.org.id, { kind: "planning", to: `q${i}@example.com`, subject: "P", text: "B" }, cfg);
    const co = await createCompany(N.ctx, { legalName: "Quota SAS" });
    const e = (await createEstablishment(N.ctx, { companyId: co.id, name: "Quota" })).id;
    const s = (await createSupplier(N.ctx, { name: "Fournisseur Q", email: "q@fournisseur.example" })).id;
    const p = (await createProduct(N.ctx, { name: "Riz", unit: "kg", category: "food" })).id;
    const o = (await createOrder(N.ctx, { establishmentId: e, supplierId: s, expectedDate: "2030-01-10" })).id;
    await saveOrderDraft(N.ctx, o, {
      expectedDate: "2030-01-10",
      lines: [{ itemId: p, amount: "1", unitPriceHt: "2" }],
    });
    await sendOrder(N.ctx, o);
    expect(await emailOrderToSupplier(N.ctx, o, "Quota")).toEqual({ emailed: false, reason: "limite_envoi" });
    expect((await orderMailStates(N.ctx, [await load(o)])).get(o)?.kind).toBe("a_transmettre");
  });
});

describe("Panier : un bon en échec n'arrête pas les autres (AC-03)", () => {
  it("le bon en panne reste en brouillon avec son message, les autres partent", async () => {
    // Panne simulée à l'envoi d'un seul fournisseur (trigger de test, retiré en fin de fichier).
    await db.execute(
      sql.raw(`CREATE OR REPLACE FUNCTION test_panne_envoi() RETURNS trigger AS $$
      BEGIN IF NEW.status = 'sent' AND NEW.supplier_id = '${broken}' THEN RAISE EXCEPTION 'panne simulée'; END IF; RETURN NEW; END
      $$ LANGUAGE plpgsql`),
    );
    await db.execute(
      sql`CREATE TRIGGER test_panne_envoi BEFORE UPDATE ON purchase_orders FOR EACH ROW EXECUTE FUNCTION test_panne_envoi()`,
    );
    const res = await submitCart(
      A.ctx,
      {
        establishmentId: est,
        send: true,
        email: true,
        lines: [
          { itemId: tomate, supplierId: withMail, amount: "2" },
          { itemId: sel, supplierId: broken, amount: "1" },
          { itemId: pain, supplierId: noMail, amount: "5" },
        ],
      },
      "Envoi",
    );
    const by = new Map(res.map((r) => [r.supplierId, r]));
    expect(by.get(withMail)).toMatchObject({ mail: { emailed: true } });
    expect(by.get(withMail)!.number).toBeTruthy();
    expect(by.get(broken)).toMatchObject({ number: null, error: expect.stringMatching(/brouillon/) });
    expect((await load(by.get(broken)!.orderId)).status).toBe("draft");
    expect(by.get(noMail)).toMatchObject({
      mail: { emailed: false, reason: "sans_adresse" },
      supplierPhone: "+33123456789",
    });
    expect(by.get(noMail)!.number).toBeTruthy();
  });
});
