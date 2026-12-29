import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import {
  addGroupEstablishment,
  cancelOrderGroup,
  createOrderGroup,
  getOrderGroup,
  groupEmailText,
  listOrderGroups,
  sendOrderGroup,
} from "@/lib/services/purchasing/order-groups";
import { cancelInvoice, createInvoice } from "@/lib/services/purchasing/purchases";
import { saveStockSettings } from "@/lib/services/purchasing/stocks-niveaux";
import { D } from "@/lib/finance";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { PriceRequestError } from "@/lib/services/purchasing/price-requests-commun";
import {
  addPriceRequestSupplier,
  createPriceRequest,
  priceRequestCatalog,
  sendPriceRequest,
  supplierLink,
} from "@/lib/services/purchasing/price-requests";
import {
  ANSWERS_PER_DAY,
  answerPriceRequest,
  publicPriceRequest,
  recordPriceAnswer,
} from "@/lib/services/purchasing/price-requests-reponses";
import {
  awardPriceRequest,
  cancelPriceRequest,
  getPriceRequest,
  listPriceRequests,
} from "@/lib/services/purchasing/price-requests-suivi";
import { convertItemToContentUnit } from "@/lib/services/purchasing/product-content-unit";
import { offerPricesForSuppliers } from "@/lib/services/purchasing/supplier-offers-lecture";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// v0.165 : demandes de prix à plusieurs fournisseurs. Données fictives ; aucun e-mail réel (pas de boîte d'envoi active).
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, s1: string, s2: string, s3: string, carotte: string, boeuf: string;
const TODAY = "2026-12-01";
const token = (link: string) => decodeURIComponent(link.split("#jeton=")[1]!);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Achats");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Achats SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Achats" })).id;
  s1 = (
    await createSupplier(A.ctx, {
      name: "Grossiste Un",
      email: "un@example.test",
      deliveryFeeMode: "fixed",
      deliveryFeeFixed: "10",
    })
  ).id;
  s2 = (await createSupplier(A.ctx, { name: "Primeur Deux" })).id;
  s3 = (await createSupplier(A.ctx, { name: "Boucher Trois" })).id;
  carotte = (await createProduct(A.ctx, { name: "Carotte", unit: "kg", category: "food", defaultSupplierId: s2 })).id;
  boeuf = (
    await createProduct(A.ctx, {
      name: "Bœuf",
      unit: "kg",
      category: "food",
      defaultSupplierId: s1,
      packLabel: "Carton",
      packSize: "5",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Demandes de prix à plusieurs fournisseurs", () => {
  let id: string, links: Awaited<ReturnType<typeof sendPriceRequest>>;

  it("catalogue : fournisseurs qui vendent chaque produit, proposés seuls", async () => {
    const c = await priceRequestCatalog(A.ctx, est);
    expect(c.items.find((i) => i.itemId === boeuf)).toMatchObject({ packSize: "5.0000", supplierIds: [s1] });
    // C19-213 : une facture annulée (saisie chez le mauvais fournisseur) ne fait pas de lui un vendeur du produit.
    const f = await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: s3,
      invoiceNumber: "ERR-1",
      invoiceDate: "2026-11-20",
      lines: [
        {
          label: "Bœuf",
          category: "food",
          quantity: "5",
          unit: "kg",
          unitPriceHt: "9",
          vatRate: "5.5",
        },
      ],
    });
    const vendeurs = async () =>
      (await priceRequestCatalog(A.ctx, est))!.items.find((i) => i.itemId === boeuf)!.supplierIds;
    expect(await vendeurs()).toContain(s3);
    await cancelInvoice(A.ctx, { id: f.id, reason: "essai" });
    expect(await vendeurs()).toEqual([s1]);
    expect(c.suppliers.find((s) => s.id === s2)).toMatchObject({ items: 1 });
    await expect(priceRequestCatalog({ ...A.ctx, role: "viewer" }, est)).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("création numérotée, contrôles, envoi avec un lien par fournisseur", async () => {
    const base = {
      establishmentId: est,
      replyBy: "2026-12-03",
      neededBy: "2026-12-05",
      lines: [
        { itemId: carotte, amount: "10" },
        { itemId: boeuf, amount: "2" },
      ],
      supplierIds: [s1, s2],
    };
    await expect(createPriceRequest(A.ctx, { ...base, supplierIds: [] }, TODAY)).rejects.toThrow(
      /au moins un fournisseur/,
    );
    await expect(
      createPriceRequest(A.ctx, { ...base, lines: [{ itemId: carotte, amount: "0" }] }, TODAY),
    ).rejects.toThrow(/au moins un produit/);
    await expect(createPriceRequest(A.ctx, { ...base, replyBy: "2026-11-30" }, TODAY)).rejects.toThrow(/passée/);
    await expect(createPriceRequest(B.ctx, base, TODAY)).rejects.toBeInstanceOf(PermissionDeniedError);
    id = await createPriceRequest(A.ctx, base, TODAY);
    const d = await getPriceRequest(A.ctx, id);
    expect(d.request).toMatchObject({ number: "DP-2026-0001", status: "brouillon" });
    expect(d.lines.map((l) => [l.label, l.amount, l.packLabel])).toEqual([
      ["Carotte", "10.0000", null],
      ["Bœuf", "2.0000", "Carton"],
    ]);
    links = await sendPriceRequest(A.ctx, id, "https://altair.test", { email: true });
    expect(links).toHaveLength(2);
    expect(links.every((l) => !l.emailed)).toBe(true); // aucune boîte d'envoi active : e-mail prérempli seulement
    expect(links.find((l) => l.supplierId === s1)!.mailto).toMatch(
      /^mailto:un@example\.test\?subject=Demande%20de%20prix%20DP-2026-0001/,
    );
    expect(links.find((l) => l.supplierId === s2)!.mailto).toBeNull();
    await expect(sendPriceRequest(A.ctx, id, "https://altair.test", { email: false })).rejects.toThrow(
      PriceRequestError,
    );
    const rs = await db
      .select()
      .from(schema.priceRequestSuppliers)
      .where(eq(schema.priceRequestSuppliers.requestId, id));
    expect(rs.every((r) => r.tokenHash && !links.some((l) => l.link.includes(r.tokenHash!)))).toBe(true); // empreinte seule
  });

  it("le fournisseur voit sa demande et répond en ligne ; l'acheteur saisit une réponse reçue par téléphone", async () => {
    const t1 = token(links.find((l) => l.supplierId === s1)!.link);
    const view = await publicPriceRequest(t1);
    expect(view).toMatchObject({
      restaurant: "Bistrot Achats",
      supplier: "Grossiste Un",
      number: "DP-2026-0001",
      open: true,
      answeredAt: null,
    });
    expect(view.lines.map((l) => l.quantity)).toEqual(["10", "10"]);
    const [lc, lb] = view.lines;
    await expect(answerPriceRequest(t1, { name: "M", prices: {} })).rejects.toThrow(/votre nom/);
    await expect(answerPriceRequest(t1, { name: "Marc", prices: { [lc!.id]: "abc" } })).rejects.toThrow(
      /Prix invalide/,
    );
    // C03-239 : « 0 » (« je n'en ai pas ») gagnait le comparatif et écrasait le prix catalogue.
    for (const zero of ["0", "0,00"])
      await expect(answerPriceRequest(t1, { name: "Marc", prices: { [lc!.id]: zero } })).rejects.toThrow(
        /laissez vide/,
      );
    await answerPriceRequest(t1, { name: "Marc Un", prices: { [lc!.id]: "2,00", [lb!.id]: "18" } });
    expect((await publicPriceRequest(t1)).lines.map((l) => l.unitPriceHt)).toEqual(["2.000000", "18.000000"]);
    // C13-072 : corrigée dans la foulée, la réponse change sans alerter de nouveau ; au plafond du jour, elle est refusée.
    const again = { name: "Marc Un", prices: { [lc!.id]: "2,00", [lb!.id]: "18" } };
    for (let i = 1; i < ANSWERS_PER_DAY; i++) await answerPriceRequest(t1, again);
    await expect(answerPriceRequest(t1, again)).rejects.toThrow(/trop de fois/);
    await recordPriceAnswer(A.ctx, id, s2, { [lc!.id]: "1,80", [lb!.id]: "" });
    await expect(recordPriceAnswer(A.ctx, id, s3, { [lc!.id]: "1" })).rejects.toThrow(/non consulté/);
    await expect(publicPriceRequest("faux")).rejects.toThrow(/plus valable/);
    const bell = await db
      .select()
      .from(schema.notifications)
      .where(
        and(eq(schema.notifications.organizationId, A.org.id), eq(schema.notifications.kind, "demande_prix_reponse")),
      );
    expect(bell).toHaveLength(1);
    expect(bell[0]).toMatchObject({
      userId: A.userId,
      title: "Grossiste Un a répondu à la demande de prix DP-2026-0001",
    });
  });

  it("comparatif frais compris : par ligne 208 € contre un seul fournisseur 210 €", async () => {
    const { comparison: c, lines } = await getPriceRequest(A.ctx, id);
    const [lc, lb] = lines;
    expect(c.lines.find((l) => l.lineId === lc!.id)!.bestSupplierId).toBe(s2);
    expect(c.lines.find((l) => l.lineId === lb!.id)!.bestSupplierId).toBe(s1);
    expect(c.single!.totalHt.toFixed()).toBe("210.00"); // 20 + 180 + 10 de livraison
    expect(c.perLine!.totalHt.toFixed()).toBe("208.00"); // 18 + 180 + 10
    expect(c.recommended!.kind).toBe("par_ligne");
    expect(c.suppliers.find((s) => s.supplierId === s2)).toMatchObject({ covered: 1, complete: false });
  });

  it("réponse à 0 € enregistrée avant le refus : lue « ne fournit pas », jamais la moins chère (C03-239)", async () => {
    const O = schema.priceRequestOffers;
    const before = (await getPriceRequest(A.ctx, id)).comparison;
    const line = before.lines.find((l) => l.bestSupplierId === s2)!.lineId;
    const [o] = (await db.select().from(O).where(eq(O.lineId, line))).filter((x) => x.unitPriceHt === "1.800000");
    await db.update(O).set({ unitPriceHt: "0" }).where(eq(O.id, o!.id));
    const after = (await getPriceRequest(A.ctx, id)).comparison.lines.find((l) => l.lineId === line)!;
    expect(after.offers.get(s2)).toBeNull();
    expect(after.bestSupplierId).toBe(s1);
    await db.update(O).set({ unitPriceHt: "1.8" }).where(eq(O.id, o!.id));
  });

  it("nouveau lien et fournisseur ajouté ; cloisonnement", async () => {
    await addPriceRequestSupplier(A.ctx, id, s3);
    await expect(addPriceRequestSupplier(A.ctx, id, s3)).rejects.toThrow(/déjà consulté/);
    const old = token(links.find((l) => l.supplierId === s2)!.link);
    const fresh = await supplierLink(A.ctx, id, s2, "https://altair.test", { email: false });
    await expect(publicPriceRequest(old)).rejects.toThrow(/plus valable/);
    expect((await publicPriceRequest(token(fresh.link))).supplier).toBe("Primeur Deux");
    // Achats masqué : personne ne lirait la réponse (C14-277). Le lien revient avec le module.
    const packs = (modulePacks: string[]) =>
      db.update(schema.organizations).set({ modulePacks }).where(eq(schema.organizations.id, A.org.id));
    await packs(["haccp"]);
    await expect(publicPriceRequest(token(fresh.link))).rejects.toThrow(/plus valable/);
    await packs([]);
    expect((await publicPriceRequest(token(fresh.link))).supplier).toBe("Primeur Deux");
    await expect(getPriceRequest(B.ctx, id)).rejects.toThrow(PriceRequestError);
    expect(await listPriceRequests(B.ctx, [])).toEqual([]);
    expect((await listPriceRequests(A.ctx, [est]))[0]).toMatchObject({ suppliers: 3, answered: 2, lines: 2 });
  });

  it("attribution : bons en brouillon par fournisseur retenu, offres mises à jour, liens fermés", async () => {
    const t1 = token(links.find((l) => l.supplierId === s1)!.link);
    const r = await awardPriceRequest(A.ctx, id, { plan: "par_ligne", expectedDate: "2026-12-05" }, TODAY);
    expect(r.orders).toHaveLength(2);
    expect(r.offersUpdated).toBe(3);
    const orders = await Promise.all(r.orders.map((o) => getOrder(A.ctx, o)));
    const o1 = orders.find((o) => o!.order.supplierId === s1)!;
    expect(o1.order).toMatchObject({
      status: "draft",
      linesHt: "180.0000",
      deliveryFeeHt: "10.0000",
      totalHt: "190.0000",
      priceRequestId: id,
    });
    expect(o1.lines.map((l) => [l.line.packs, l.line.quantity, l.line.unitPriceHt])).toEqual([
      ["2.0000", "10.0000", "18.000000"],
    ]);
    const o2 = orders.find((o) => o!.order.supplierId === s2)!;
    expect(o2.order.totalHt).toBe("18.0000");
    const offers = await db
      .select()
      .from(schema.supplierOffers)
      .where(eq(schema.supplierOffers.organizationId, A.org.id));
    expect(
      offers
        .map((o) => [o.supplierId === s1 ? "s1" : "s2", o.itemId === boeuf ? "boeuf" : "carotte", o.priceHt, o.source])
        .sort(),
    ).toEqual([
      ["s1", "boeuf", "18.000000", "demande_prix"],
      ["s1", "carotte", "2.000000", "demande_prix"],
      ["s2", "carotte", "1.800000", "demande_prix"],
    ]);
    expect((await getPriceRequest(A.ctx, id)).request.status).toBe("attribuee");
    await expect(publicPriceRequest(t1)).rejects.toThrow(/plus valable/);
    await expect(
      awardPriceRequest(A.ctx, id, { plan: "par_ligne", expectedDate: "2026-12-05" }, TODAY),
    ).rejects.toThrow(/envoyée/);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "price_request.award")));
    expect(audit).toHaveLength(1);
  });

  it("prix négocié reporté sur l'offre utilisée par les commandes, colis gardé, prix catalogue à jour (C03-029)", async () => {
    const vin = (
      await createProduct(A.ctx, { name: "Vin rouge", unit: "bouteille", category: "beverage", defaultSupplierId: s1 })
    ).id;
    await db.update(schema.purchaseItems).set({ supplierRef: "VR6" }).where(eq(schema.purchaseItems.id, vin));
    await db.insert(schema.supplierOffers).values({
      organizationId: A.org.id,
      itemId: vin,
      supplierId: s1,
      supplierRef: "VR6",
      priceHt: "60",
      contentQuantity: "6",
      contentUnit: "bouteille",
      priceDate: "2026-11-01",
      source: "manual",
      createdBy: A.userId,
    });
    const base = { establishmentId: est, replyBy: "2026-12-03", supplierIds: [s1] };
    await expect(
      createPriceRequest(A.ctx, { ...base, neededBy: "2026-02-31", lines: [{ itemId: vin, amount: "6" }] }, TODAY),
    ).rejects.toThrow(/Date de livraison incomplète/);
    const rid = await createPriceRequest(A.ctx, { ...base, lines: [{ itemId: vin, amount: "8" }] }, TODAY);
    await sendPriceRequest(A.ctx, rid, "https://altair.test", { email: false });
    const [line] = (await getPriceRequest(A.ctx, rid)).lines;
    await recordPriceAnswer(A.ctx, rid, s1, { [line!.id]: "8" });
    const won = await awardPriceRequest(A.ctx, rid, { plan: "par_ligne", expectedDate: "2026-12-05" }, TODAY);
    // 8 bouteilles chez un fournisseur qui livre par 6 : 2 colis de 6, soit 12 bouteilles à 8 €.
    expect(
      (await getOrder(A.ctx, won.orders[0]!))!.lines.map(({ line: l }) => [l.packs, l.packSize, l.quantity, l.lineHt]),
    ).toEqual([["2.0000", "6.0000", "12.0000", "96.0000"]]);
    const offers = await db.select().from(schema.supplierOffers).where(eq(schema.supplierOffers.itemId, vin));
    expect(offers.map((o) => [o.supplierRef, o.priceHt, o.contentQuantity])).toEqual([["VR6", "48.000000", "6.0000"]]);
    const items = [{ id: vin, unit: "bouteille", supplierRef: "VR6" }];
    expect((await offerPricesForSuppliers(A.ctx, [s1], items)).get(s1)!.get(vin)!.price).toBe("8.000000");
    const [it] = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, vin));
    expect(it!.catalogPriceHt).toBe("8.000000");
  });

  it("annulation : les liens cessent de fonctionner", async () => {
    const id2 = await createPriceRequest(
      A.ctx,
      { establishmentId: est, replyBy: "2026-12-03", lines: [{ itemId: carotte, amount: "5" }], supplierIds: [s2] },
      TODAY,
    );
    const [l] = await sendPriceRequest(A.ctx, id2, "https://altair.test", { email: false });
    await cancelPriceRequest(A.ctx, id2);
    await expect(publicPriceRequest(token(l!.link))).rejects.toThrow(/plus valable/);
    await expect(
      awardPriceRequest(A.ctx, id2, { plan: "un_fournisseur", expectedDate: "2026-12-05" }, TODAY),
    ).rejects.toThrow(/envoyée/);
    expect((await getPriceRequest(A.ctx, id2)).request.number).toBe("DP-2026-0003");
  });

  it("produit passé au litre pendant la demande : quantité et prix suivent, sans multiplier la commande (C03-208)", async () => {
    const fut = (
      await createProduct(A.ctx, {
        name: "Fût bière 30L",
        unit: "fût",
        category: "beverage",
        defaultSupplierId: s2,
      })
    ).id;
    const rid = await createPriceRequest(
      A.ctx,
      { establishmentId: est, replyBy: "2026-12-03", supplierIds: [s2], lines: [{ itemId: fut, amount: "2" }] },
      TODAY,
    );
    const [sent] = await sendPriceRequest(A.ctx, rid, "https://altair.test", { email: false });
    const [line] = (await getPriceRequest(A.ctx, rid)).lines;
    await recordPriceAnswer(A.ctx, rid, s2, { [line!.id]: "51" });
    await convertItemToContentUnit(A.ctx, fut);
    const seen = await publicPriceRequest(token(sent!.link));
    expect(seen.lines.map((l) => [l.unit, l.quantity, l.unitPriceHt])).toEqual([["L", "60", "1.700000"]]);
    const won = await awardPriceRequest(A.ctx, rid, { plan: "par_ligne", expectedDate: "2026-12-05" }, TODAY);
    expect(
      (await getOrder(A.ctx, won.orders[0]!))!.lines.map(({ line: l }) => [l.packs, l.quantity, l.lineHt]),
    ).toEqual([["2.0000", "60.0000", "102.0000"]]);
    const offer = (await offerPricesForSuppliers(A.ctx, [s2], [{ id: fut, unit: "L", supplierRef: null }])).get(s2)!;
    expect(offer.get(fut)!.price).toBe("1.700000");
  });
});

describe("Commandes groupées réparties par établissement", () => {
  let est2: string, gid: string;
  beforeAll(async () => {
    const [co] = await db
      .select({ id: schema.companies.id })
      .from(schema.companies)
      .where(eq(schema.companies.organizationId, A.org.id));
    est2 = (await createEstablishment(A.ctx, { companyId: co!.id, name: "Brasserie Achats" })).id;
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: s1,
      invoiceNumber: "G-1",
      invoiceDate: "2026-11-20",
      lines: [
        {
          label: "Carotte",
          category: "food",
          quantity: "2",
          unit: "kg",
          unitPriceHt: "2.00",
          vatRate: "5,5",
          trackPrice: true,
        },
      ],
    });
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-25" })).id;
    await saveInventoryCounts(A.ctx, inv, [{ itemId: carotte, quantity: "2" }]);
    await validateInventory(A.ctx, inv);
    await saveStockSettings(A.ctx, est, [{ itemId: carotte, targetStock: "10" }]);
  });

  it("un bon par établissement, prérempli ; frais répartis au prorata, au centime", async () => {
    await expect(
      createOrderGroup(A.ctx, { supplierId: s1, expectedDate: "2026-12-08", establishmentIds: [est] }),
    ).rejects.toThrow(/au moins deux établissements/);
    await expect(
      createOrderGroup(
        { ...A.ctx, role: "viewer" },
        { supplierId: s1, expectedDate: "2026-12-08", establishmentIds: [est, est2] },
      ),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    const r = await createOrderGroup(A.ctx, {
      supplierId: s1,
      expectedDate: "2026-12-08",
      establishmentIds: [est, est2],
    });
    gid = r.id;
    let g = await getOrderGroup(A.ctx, gid);
    expect(g.orders).toHaveLength(2);
    const mine = g.orders.find((o) => o.establishment.id === est)!;
    expect(r.prefilled).toBeGreaterThan(0);
    expect(mine.lines.map((l) => [l.name, l.line.quantity])).toContainEqual(["Carotte", "8.0000"]);
    const other = g.orders.find((o) => o.establishment.id === est2)!;
    // Saisie d'un bon de chaque établissement : 10 € de livraison répartis 1/3 – 2/3.
    await saveOrderDraft(A.ctx, mine.order.id, {
      expectedDate: "2026-12-20",
      lines: [{ itemId: carotte, amount: "10", unitPriceHt: "2" }],
    });
    await saveOrderDraft(A.ctx, other.order.id, {
      expectedDate: "2026-12-08",
      lines: [{ itemId: carotte, amount: "20", unitPriceHt: "2" }],
    });
    g = await getOrderGroup(A.ctx, gid);
    expect(
      g.orders.map((o) => [o.establishment.name, o.order.linesHt, o.order.deliveryFeeHt, o.order.expectedDate]),
    ).toEqual([
      ["Bistrot Achats", "20.0000", "3.3300", "2026-12-08"],
      ["Brasserie Achats", "40.0000", "6.6700", "2026-12-08"],
    ]);
    expect(g.totals.feeHt.toFixed()).toBe("10.00");
    expect(g.items).toEqual([expect.objectContaining({ name: "Carotte", quantity: new D("30") })]);
    await expect(sendOrder(A.ctx, mine.order.id)).rejects.toThrow(/commande groupée/);
  });

  it("envoi consolidé : numéros BC et GC, un seul e-mail avec une liste par établissement", async () => {
    const extra = await addGroupEstablishment(
      A.ctx,
      gid,
      (
        await createEstablishment(A.ctx, {
          companyId: (
            await db
              .select({ id: schema.companies.id })
              .from(schema.companies)
              .where(eq(schema.companies.organizationId, A.org.id))
          )[0]!.id,
          name: "Café Vide",
        })
      ).id,
    );
    const number = await sendOrderGroup(A.ctx, gid, TODAY);
    expect(number).toBe("GC-2026-0001");
    const g = await getOrderGroup(A.ctx, gid);
    expect(g.group.status).toBe("sent");
    expect(g.orders.every((o) => o.order.status === "sent" && /^BC-/.test(o.order.number!))).toBe(true);
    expect(g.orders.map((o) => o.order.id)).not.toContain(extra); // bon vide retiré
    const mail = groupEmailText(g, "Achats SAS");
    expect(mail.subject).toMatch(
      /Commande groupée GC-2026-0001 — Achats SAS — 2 établissements — livraison le 08\/12\/2026/,
    );
    expect(mail.body).toMatch(/Bistrot Achats \(commande BC-/);
    expect(mail.body).toMatch(/Total par produit :\n- Carotte : 30 kg/);
    expect(mail.body).toMatch(/Montant estimé : 70,00 € HT/);
    await expect(sendOrderGroup(A.ctx, gid, TODAY)).rejects.toThrow(/déjà envoyée/);
    expect((await listOrderGroups(A.ctx, [est, est2]))[0]).toMatchObject({ orders: 2, totalHt: "70.0000" });
    expect(await listOrderGroups(A.ctx, [est])).toEqual([]); // groupe pas entièrement visible
    await expect(getOrderGroup(B.ctx, gid)).rejects.toThrow(/introuvable/);
  });

  it("annulation d'un brouillon : bons supprimés", async () => {
    const { id } = await createOrderGroup(A.ctx, {
      supplierId: s2,
      expectedDate: "2026-12-09",
      establishmentIds: [est, est2],
      prefill: false,
    });
    await cancelOrderGroup(A.ctx, id, TODAY);
    const g = await getOrderGroup(A.ctx, id);
    expect(g.group.status).toBe("cancelled");
    expect(g.orders).toEqual([]);
  });
});
