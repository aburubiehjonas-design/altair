import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  createSupplier,
  getSupplier,
  setSupplierPlanningTerms,
} from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import {
  saveOffer,
  setOfferHidden,
  archiveOffer,
  archiveSupplierOffers,
} from "@/lib/services/purchasing/supplier-offers";
import { listAllOffers } from "@/lib/services/purchasing/supplier-offers-lecture";
import { getOrder, listOrders, orderCounts } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { supplierCatalogUnchecked } from "@/lib/services/purchasing/orders-lecture";
import { orderingCatalog, receptionsByDate, submitCart } from "@/lib/services/purchasing/order-catalog";
import {
  saveSupplierLogo,
  supplierLogo,
  suggestSuppliers,
  suppliersWithLogo,
  supplierReferenceCounts,
} from "@/lib/services/purchasing/supplier-directory";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, metro: string, primeur: string, sansMail: string, tomate: string, huile: string, sel: string;
// Samedi 05/12/2026 à 10 h, heure de Paris (UTC+1).
const NOW = new Date("2026-12-05T09:00:00Z");
const LATE = new Date("2026-12-05T15:30:00Z"); // 16 h 30 : heure limite de 15 h passée

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Achats");
  B = await makeTenant("AutreAchats");
  const co = await createCompany(A.ctx, { legalName: "Achats SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Test" })).id;
  metro = (
    await createSupplier(A.ctx, {
      name: "Grossiste Test",
      email: "commandes@grossiste.example",
      minOrderHt: "100",
      orderCutoff: "15:00",
      leadTimeDays: 1,
      deliveryDays: [2, 4],
    })
  ).id;
  primeur = (
    await createSupplier(A.ctx, {
      name: "Primeur Test",
      email: "primeur@example.com",
      minOrderHt: "20",
      leadTimeDays: 1,
      deliveryDays: [1, 2, 3, 4, 5, 6],
    })
  ).id;
  sansMail = (await createSupplier(A.ctx, { name: "Épicerie sans e-mail" })).id;
  tomate = (
    await createProduct(A.ctx, {
      name: "Tomate ronde",
      unit: "kg",
      category: "food",
      family: "Légumes",
      defaultSupplierId: primeur,
      catalogPriceHt: "2,40",
    })
  ).id;
  huile = (
    await createProduct(A.ctx, {
      name: "Huile d'olive",
      unit: "L",
      category: "food",
      packLabel: "Bidon",
      packSize: "5",
      defaultSupplierId: metro,
      catalogPriceHt: "7",
    })
  ).id;
  sel = (
    await createProduct(A.ctx, {
      name: "Sel fin",
      unit: "kg",
      category: "food",
      defaultSupplierId: sansMail,
      catalogPriceHt: "0,80",
    })
  ).id;
  // Mercuriales : la tomate est moins chère chez le grossiste (2,10 €/kg en colis de 6 kg) que chez le primeur (prix catalogue 2,40).
  await saveOffer(A.ctx, {
    itemId: tomate,
    supplierId: metro,
    priceHt: "12,60",
    contentQuantity: "6",
    contentUnit: "kg",
    supplierRef: "TOM-6",
  });
  await saveOffer(A.ctx, {
    itemId: huile,
    supplierId: metro,
    priceHt: "32,50",
    contentQuantity: "5",
    contentUnit: "L",
    supplierRef: "HUI-5",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Commander au catalogue", () => {
  it("chaque produit montre ses fournisseurs, le moins cher qui livre, et la livraison selon l'heure limite", async () => {
    const cat = await orderingCatalog(A.ctx, est, NOW);
    const t = cat.items.find((i) => i.itemId === tomate)!;
    expect(t.offers.map((o) => [o.supplierId, o.unitPriceHt, o.source])).toEqual([
      [metro, "2.100000", "mercuriale"],
      [primeur, "2.400000", "catalogue"],
    ]);
    expect(t.cheapest).toBe(metro);
    expect(t.earliest).toBe(primeur); // le primeur livre lundi 07/12, le grossiste mardi 08/12
    const g = cat.suppliers.find((s) => s.id === metro)!;
    expect([g.delivery, g.cutoffPassed]).toEqual(["2026-12-08", false]);
    expect(cat.suppliers.find((s) => s.id === primeur)!.delivery).toBe("2026-12-07");
    // Après l'heure limite, la commande passe demain : livraison suivante.
    const late = await orderingCatalog(A.ctx, est, LATE);
    expect(late.suppliers.find((s) => s.id === metro)).toMatchObject({ cutoffPassed: true, delivery: "2026-12-08" });
    expect(cat.items.find((i) => i.itemId === huile)!.offers[0]!.unitPriceHt).toBe("6.500000");
  });

  it("isolé par organisation et réservé aux droits achats", async () => {
    await expect(orderingCatalog(B.ctx, est, NOW)).rejects.toThrow();
    await expect(
      submitCart(
        { ...A.ctx, role: "viewer" },
        { establishmentId: est, lines: [{ itemId: tomate, supplierId: metro, amount: "1" }] },
        "Test",
      ),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("le panier crée un bon par fournisseur au prix du catalogue (jamais celui du navigateur), refuse un fournisseur sans prix", async () => {
    await expect(
      submitCart(
        A.ctx,
        { establishmentId: est, lines: [{ itemId: sel, supplierId: metro, amount: "1" }] },
        "Test",
        NOW,
      ),
    ).rejects.toThrow(/pas de prix connu/);
    const r = await submitCart(
      A.ctx,
      {
        establishmentId: est,
        send: false,
        lines: [
          { itemId: tomate, supplierId: primeur, amount: "5" },
          { itemId: huile, supplierId: metro, amount: "2" },
        ],
      },
      "Test",
      NOW,
    );
    expect(r.map((x) => [x.supplierName, x.number, x.expectedDate, x.mail])).toEqual([
      ["Primeur Test", null, "2026-12-07", null],
      ["Grossiste Test", null, "2026-12-08", null],
    ]);
    const huileOrder = (await getOrder(A.ctx, r.find((x) => x.supplierId === metro)!.orderId))!;
    expect(huileOrder.order.status).toBe("draft");
    expect(huileOrder.lines.map((l) => [l.line.packs, l.line.quantity, l.line.unitPriceHt, l.line.lineHt])).toEqual([
      ["2.0000", "10.0000", "6.500000", "65.0000"],
    ]);
  });

  it("valider et envoyer : numéro, e-mail en file à l'adresse du fournisseur, puis réception attendue", async () => {
    // Sans boîte d'envoi reliée : la commande est validée, l'e-mail ne part pas et c'est dit.
    const r0 = await submitCart(
      A.ctx,
      { establishmentId: est, send: true, email: true, lines: [{ itemId: tomate, supplierId: primeur, amount: "10" }] },
      "Bistrot Test",
      NOW,
    );
    expect(r0[0]!.number).toMatch(/^BC-\d{4}-\d{4}$/);
    expect(r0[0]!.mail).toEqual({ emailed: false, reason: "sans_boite" });
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: {
        address: "achats@bistrot.example",
        senderName: "Bistrot Test",
        appUrl: "http://localhost:3000",
      },
    });
    const cart = [
      { itemId: tomate, supplierId: metro, amount: "3" },
      { itemId: huile, supplierId: metro, amount: "1" },
      { itemId: sel, supplierId: sansMail, amount: "4" },
    ];
    // Franco (v0.296) : Grossiste sous son minimum (70,30 € pour 100 €) : rien n'est créé.
    const before = (
      await db
        .select()
        .from(schema.purchaseOrders)
        .where(eq(schema.purchaseOrders.organizationId, A.ctx.organizationId))
    ).length;
    await expect(
      submitCart(A.ctx, { establishmentId: est, send: true, email: true, lines: cart }, "Bistrot Test", NOW),
    ).rejects.toThrow(/Franco non atteint chez Grossiste Test/);
    expect(
      (
        await db
          .select()
          .from(schema.purchaseOrders)
          .where(eq(schema.purchaseOrders.organizationId, A.ctx.organizationId))
      ).length,
    ).toBe(before);
    await db.update(schema.suppliers).set({ minOrderHt: "50" }).where(eq(schema.suppliers.id, metro));
    const r = await submitCart(
      A.ctx,
      { establishmentId: est, send: true, email: true, lines: cart },
      "Bistrot Test",
      NOW,
    );
    const g = r.find((x) => x.supplierId === metro)!;
    expect(g.mail).toEqual({ emailed: true, to: "commandes@grossiste.example", attached: true });
    expect(r.find((x) => x.supplierId === sansMail)!.mail).toEqual({ emailed: false, reason: "sans_adresse" });
    const [mail] = await db
      .select()
      .from(schema.emailOutbox)
      .where(
        and(
          eq(schema.emailOutbox.organizationId, A.ctx.organizationId),
          eq(schema.emailOutbox.kind, "commande_fournisseur"),
        ),
      );
    expect(mail!.toEmail).toBe("commandes@grossiste.example");
    expect(mail!.subject).toContain(g.number!);
    expect(mail!.text).toContain("Tomate ronde (réf. TOM-6)");
    expect(mail!.text).toContain("Bistrot Test");
    // Bon de commande PDF joint (v0.213), nommé numéro + fournisseur + date de commande (v0.441).
    const [att] = await db
      .select()
      .from(schema.emailAttachments)
      .where(eq(schema.emailAttachments.id, mail!.attachmentId!));
    expect(att!.fileName).toMatch(new RegExp(`^${g.number}-Grossiste-Test-\\d{4}-\\d{2}-\\d{2}\\.pdf$`));
    expect(Buffer.from(att!.content!).subarray(0, 5).toString()).toBe("%PDF-");
    const o = (await getOrder(A.ctx, g.orderId))!;
    expect([o.order.status, o.order.emailedTo]).toEqual(["sent", "commandes@grossiste.example"]);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, g.orderId), eq(schema.auditLog.action, "purchase_order.email")));
    expect(audit).toHaveLength(1);
    // Réceptions : attendue à sa date, puis « reçue » une fois réceptionnée.
    const rec = await receptionsByDate(A.ctx, [est], NOW);
    // L'accueil ne lit que ce qui reste à recevoir (C10-130) : les mêmes livraisons, sans celles déjà reçues.
    const restantes = (d: typeof rec) => d.days.flatMap((x) => x.orders).filter((o) => o.state !== "recue");
    const aRecevoir = (now: Date) => receptionsByDate(A.ctx, [est], now, undefined, { aRecevoir: true });
    expect((await aRecevoir(NOW)).days.flatMap((x) => x.orders)).toEqual(restantes(rec));
    expect(restantes(rec).length).toBeGreaterThan(0);
    expect(rec.days.find((d) => d.day === "2026-12-08")!.orders.find((x) => x.id === g.orderId)).toMatchObject({
      state: "a_venir",
      emailed: true,
      toTransmit: false,
      lines: 2,
    });
    // Sans adresse e-mail : attendue aussi, mais signalée « à transmettre » (audit Achats 23/12).
    const noMail = r.find((x) => x.supplierId === sansMail)!;
    expect(rec.days.flatMap((d) => d.orders).find((x) => x.id === noMail.orderId)).toMatchObject({ toTransmit: true });
    await receiveOrder(A.ctx, g.orderId, {
      receivedDate: "2026-12-05",
      lines: o.lines.map((l) => ({
        lineId: l.line.id,
        receivedQuantity: l.line.quantity,
        receivedUnitPriceHt: l.line.unitPriceHt,
      })),
    });
    const after = await receptionsByDate(A.ctx, [est], NOW);
    expect((await aRecevoir(NOW)).days.flatMap((x) => x.orders)).toEqual(restantes(after));
    expect(after.days.flatMap((d) => d.orders).find((x) => x.id === g.orderId)!.state).toBe("recue");
    expect((await receptionsByDate(B.ctx, [est])).days).toEqual([]);
  });

  it("historique par date et compteurs par état", async () => {
    const counts = await orderCounts(A.ctx, [est]);
    expect(counts.draft).toBe(2);
    expect(counts.received).toBe(1);
    const hist = await listOrders(A.ctx, [est], { byDate: true });
    expect(hist[0]!.lineCount).toBeGreaterThan(0);
    expect(
      (await listOrders(A.ctx, [est], { status: "a_recevoir" })).every((o) =>
        ["sent", "confirmed"].includes(o.order.status),
      ),
    ).toBe(true);
    // Historique long : la page ne charge que les plus récentes (limit), dans le même ordre.
    const first = await listOrders(A.ctx, [est], { byDate: true, limit: 1 });
    expect(first.map((o) => o.order.id)).toEqual([hist[0]!.order.id]);
    // Recherche (C03-256) : même résultat qu'en filtrant tout l'historique, limitée elle aussi, sans rien d'un autre fournisseur.
    const name = hist[0]!.supplierName;
    const same = hist.filter((o) => o.supplierName === name).map((o) => o.order.id);
    const hits = await listOrders(A.ctx, [est], { byDate: true, q: name.toUpperCase() });
    expect(hits.map((o) => o.order.id)).toEqual(expect.arrayContaining(same));
    expect(await listOrders(A.ctx, [est], { byDate: true, q: name, limit: 1 })).toHaveLength(1);
    const numbered = hist.find((o) => o.order.number)!;
    expect(
      (await listOrders(A.ctx, [est], { byDate: true, q: numbered.order.number! })).map((o) => o.order.id),
    ).toContain(numbered.order.id);
    expect(await listOrders(A.ctx, [est], { byDate: true, q: "zzz introuvable" })).toEqual([]);
  });

  it("réceptions : une commande en retard de plus de 60 jours quitte la page et est comptée", async () => {
    const open = (await listOrders(A.ctx, [est], { status: "a_recevoir" }))[0];
    const later = new Date(Date.parse(`${open?.order.expectedDate ?? "2026-12-08"}T09:00:00Z`) + 61 * 86_400_000);
    const rec = await receptionsByDate(A.ctx, [est], later);
    if (open) {
      expect(rec.stale).toBeGreaterThan(0);
      expect(rec.days.flatMap((d) => d.orders).some((o) => o.id === open.order.id)).toBe(false);
    } else expect(rec.stale).toBe(0);
    expect((await receptionsByDate(A.ctx, [est], NOW)).stale).toBe(0);
  });
});

describe("Fiche fournisseur", () => {
  it("suggestions de l'annuaire (sans réseau) avec TVA calculée", async () => {
    const fetcher = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            siren: "552100554",
            nom_complet: "EXEMPLE DISTRIBUTION",
            siege: {
              siret: "55210055400013",
              numero_voie: "12",
              type_voie: "RUE",
              libelle_voie: "DES HALLES",
              code_postal: "75001",
              libelle_commune: "PARIS",
              etat_administratif: "A",
              activite_principale: "46.39B",
            },
          },
        ],
      }),
    });
    const r = await suggestSuppliers(A.ctx, "exemple distribution", fetcher);
    expect(r).toEqual([
      expect.objectContaining({
        siret: "55210055400013",
        name: "Exemple Distribution",
        addressLine: "12 Rue Des Halles",
        postalCode: "75001",
        city: "Paris",
        vatNumber: "FR96552100554",
        closed: false,
      }),
    ]);
    expect(await suggestSuppliers(A.ctx, "ab", fetcher)).toEqual([]);
    await expect(suggestSuppliers({ ...A.ctx, role: "viewer" }, "exemple", fetcher)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });

  it("logo : format vérifié par sa signature, 300 Ko au plus, isolé, retirable", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    await expect(saveSupplierLogo(A.ctx, metro, new TextEncoder().encode("<svg onload=alert(1)>"))).rejects.toThrow(
      /Format/,
    );
    await expect(saveSupplierLogo(A.ctx, metro, new Uint8Array(300 * 1024 + 1).fill(0x89))).rejects.toThrow(/300 Ko/);
    await saveSupplierLogo(A.ctx, metro, png);
    expect((await supplierLogo(A.ctx, metro))!.mime).toBe("image/png");
    expect((await suppliersWithLogo(A.ctx)).has(metro)).toBe(true);
    expect(await supplierLogo(B.ctx, metro)).toBeNull();
    await expect(saveSupplierLogo(B.ctx, metro, png)).rejects.toThrow(/introuvable/);
    await saveSupplierLogo(A.ctx, metro, null);
    expect(await supplierLogo(A.ctx, metro)).toBeNull();
  });

  it("mercuriales : références actives, prix ramené au kg ou au litre, compteur par fournisseur", async () => {
    const all = await listAllOffers(A.ctx);
    expect(all.map((o) => [o.itemName, o.normalized?.toString(), o.base.label])).toEqual([
      ["Huile d'olive", "6.5", "par L"],
      ["Tomate ronde", "2.1", "par kg"],
    ]);
    expect((await supplierReferenceCounts(A.ctx)).get(metro)!.refs).toBe(2);
    expect(await listAllOffers(B.ctx)).toEqual([]);
  });

  it("masquer une ligne de mercuriale : plus proposée dans Commandes, l'autre fournisseur reste ; réaffichable, audité (v0.222)", async () => {
    const off = (await listAllOffers(A.ctx)).find(
      (o) => o.offer.itemId === tomate && o.offer.supplierId === metro,
    )!.offer;
    await expect(setOfferHidden({ ...A.ctx, role: "viewer" }, off.id, true)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(setOfferHidden(B.ctx, off.id, true)).rejects.toThrow();
    await setOfferHidden(A.ctx, off.id, true);
    let t = (await orderingCatalog(A.ctx, est, NOW)).items.find((i) => i.itemId === tomate)!;
    expect(t.offers.map((o) => o.supplierId)).toEqual([primeur]);
    expect((await listAllOffers(A.ctx)).find((o) => o.offer.id === off.id)!.offer.hiddenAt).not.toBeNull(); // toujours dans la mercuriale
    // Ni proposée ni préremplie sur un bon ou une commande groupée chez ce fournisseur (C03-315).
    const chez = async (supplierId: string) =>
      (await supplierCatalogUnchecked(A.ctx, { supplierId, establishmentId: est })).map((c) => c.itemId);
    expect(await chez(metro)).not.toContain(tomate);
    expect(await chez(primeur)).toContain(tomate);
    await setOfferHidden(A.ctx, off.id, false);
    expect(await chez(metro)).toContain(tomate);
    t = (await orderingCatalog(A.ctx, est, NOW)).items.find((i) => i.itemId === tomate)!;
    expect(t.offers.map((o) => o.supplierId)).toEqual([metro, primeur]);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.entityId, off.id)));
    expect(
      audit
        .map((a) => a.action)
        .filter((x) => x.startsWith("supplier_offer.h") || x === "supplier_offer.show")
        .sort(),
    ).toEqual(["supplier_offer.hide", "supplier_offer.show"]);
  });

  it("produit retiré de la mercuriale : retiré de Commandes chez ce fournisseur, même s'il était le fournisseur habituel (v0.222)", async () => {
    const huileOffer = (await listAllOffers(A.ctx)).find((o) => o.offer.itemId === huile)!.offer;
    await archiveOffer(A.ctx, huileOffer.id);
    const cat = await orderingCatalog(A.ctx, est, NOW);
    expect(cat.items.some((i) => i.itemId === huile)).toBe(false); // avant : restait proposé au prix catalogue du grossiste
    const [h] = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, huile));
    expect(h!.defaultSupplierId).toBeNull();
    // Toute la mercuriale du grossiste : la tomate reste chez le primeur (son fournisseur habituel, sans mercuriale).
    await archiveSupplierOffers(A.ctx, metro);
    const t = (await orderingCatalog(A.ctx, est, NOW)).items.find((i) => i.itemId === tomate)!;
    expect(t.offers.map((o) => [o.supplierId, o.source])).toEqual([[primeur, "catalogue"]]);
    const [tm] = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, tomate));
    expect(tm!.defaultSupplierId).toBe(primeur);
  });
  it("refuse une date que le fournisseur ne peut pas livrer (jours de livraison, délai, heure limite) (v0.256)", async () => {
    // Primeur : livre du lundi au samedi, délai 1 jour ; commande le samedi → dimanche impossible, lundi au plus tôt.
    const line = [{ itemId: tomate, supplierId: primeur, amount: "1" }];
    await expect(
      submitCart(
        A.ctx,
        {
          establishmentId: est,
          send: false,
          lines: line,
          suppliers: { [primeur]: { expectedDate: "2026-12-06", comment: null } },
        },
        "Test",
        NOW,
      ),
    ).rejects.toThrow(
      /Primeur Test ne peut pas livrer le dimanche 6 décembre : première livraison possible le lundi 7 décembre/,
    );
    const ok = await submitCart(
      A.ctx,
      {
        establishmentId: est,
        send: false,
        lines: line,
        suppliers: { [primeur]: { expectedDate: "2026-12-08", comment: null } },
      },
      "Test",
      NOW,
    );
    expect(ok[0]!.expectedDate).toBe("2026-12-08");
  });
});

describe("Franco en bouteilles ou en litres (v0.429)", () => {
  it("le panier vérifie le franco dans l'unité du fournisseur ; la fiche et le planning le règlent", async () => {
    const cave = (
      await createSupplier(A.ctx, { name: "Cave Franco", minOrderHt: "24", minOrderUnit: "bouteille", leadTimeDays: 1 })
    ).id;
    expect(await getSupplier(A.ctx, cave)).toMatchObject({
      minOrderHt: null,
      minOrderQuantity: "24.0000",
      minOrderUnit: "bouteille",
    });
    const vin = (
      await createProduct(A.ctx, {
        name: "Côtes du Rhône",
        unit: "bouteille",
        category: "beverage",
        packLabel: "Carton",
        packSize: "6",
        defaultSupplierId: cave,
        catalogPriceHt: "5",
      })
    ).id;
    const eau = (
      await createProduct(A.ctx, {
        name: "Eau plate 1,5 L",
        unit: "pièce",
        category: "beverage",
        netQuantity: "1,5",
        netUnit: "L",
        defaultSupplierId: cave,
        catalogPriceHt: "0,50",
      })
    ).id;
    const cat = await orderingCatalog(A.ctx, est, NOW);
    expect(cat.suppliers.find((s) => s.id === cave)!.franco).toEqual({ unit: "bouteille", min: "24" });
    // 3 cartons (18 bouteilles) + 4 eaux = 22 bouteilles, sous les 24 : refusé, rien n'est créé.
    await expect(
      submitCart(
        A.ctx,
        {
          establishmentId: est,
          send: true,
          email: false,
          lines: [
            { itemId: vin, supplierId: cave, amount: "3" },
            { itemId: eau, supplierId: cave, amount: "4" },
          ],
        },
        "Test",
        NOW,
      ),
    ).rejects.toThrow(
      /Franco non atteint chez Cave Franco : minimum 24 bouteilles, commande 22 bouteilles \(encore 2 bouteilles\)/,
    );
    const ok = await submitCart(
      A.ctx,
      {
        establishmentId: est,
        send: true,
        email: false,
        lines: [
          { itemId: vin, supplierId: cave, amount: "3" },
          { itemId: eau, supplierId: cave, amount: "6" },
        ],
      },
      "Test",
      NOW,
    );
    expect(ok[0]!.number).toMatch(/^BC-/);
    // En litres : 3 cartons de 75 cl (13,5 L) + 6 eaux (9 L) = 22,5 L pour 30 L.
    await db
      .update(schema.purchaseItems)
      .set({ netQuantity: "75", netUnit: "cl" })
      .where(eq(schema.purchaseItems.id, vin));
    expect(await setSupplierPlanningTerms(A.ctx, cave, { minOrderHt: "30", minOrderUnit: "L" })).toMatchObject({
      minOrderHt: null,
      minOrderQuantity: "30.0000",
      minOrderUnit: "L",
    });
    const draft = await submitCart(
      A.ctx,
      {
        establishmentId: est,
        send: false,
        lines: [
          { itemId: vin, supplierId: cave, amount: "3" },
          { itemId: eau, supplierId: cave, amount: "6" },
        ],
      },
      "Test",
      NOW,
    );
    const o = (await getOrder(A.ctx, draft[0]!.orderId))!;
    expect([o.belowMinimum, o.francoReached]).toEqual([true, "22.5"]);
    // Retour en euros : la quantité est effacée.
    expect(await setSupplierPlanningTerms(A.ctx, cave, { minOrderHt: "100", minOrderUnit: "eur" })).toMatchObject({
      minOrderHt: "100.0000",
      minOrderQuantity: null,
      minOrderUnit: null,
    });
    expect(await setSupplierPlanningTerms(A.ctx, cave, { minOrderHt: "12", minOrderUnit: "bouteille" })).toMatchObject({
      minOrderHt: null,
      minOrderQuantity: "12.0000",
    });
    expect(await setSupplierPlanningTerms(A.ctx, cave, { minOrderHt: "150" })).toMatchObject({
      minOrderHt: "150.0000",
      minOrderQuantity: null,
      minOrderUnit: null,
    });
  });
});
