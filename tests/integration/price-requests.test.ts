import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createSupplier } from "@/lib/services/purchases";
import { createProduct } from "@/lib/services/products";
import { getOrder } from "@/lib/services/orders";
import {
  PriceRequestError, addPriceRequestSupplier, answerPriceRequest, awardPriceRequest, cancelPriceRequest, createPriceRequest, getPriceRequest, listPriceRequests,
  priceRequestCatalog, publicPriceRequest, recordPriceAnswer, sendPriceRequest, supplierLink,
} from "@/lib/services/price-requests";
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
  s1 = (await createSupplier(A.ctx, { name: "Grossiste Un", email: "un@example.test", deliveryFeeMode: "fixed", deliveryFeeFixed: "10" })).id;
  s2 = (await createSupplier(A.ctx, { name: "Primeur Deux" })).id;
  s3 = (await createSupplier(A.ctx, { name: "Boucher Trois" })).id;
  carotte = (await createProduct(A.ctx, { name: "Carotte", unit: "kg", category: "food", defaultSupplierId: s2 })).id;
  boeuf = (await createProduct(A.ctx, { name: "Bœuf", unit: "kg", category: "food", defaultSupplierId: s1, packLabel: "Carton", packSize: "5" })).id;
});
afterAll(async () => { await pool.end(); });

describe("Demandes de prix à plusieurs fournisseurs", () => {
  let id: string, links: Awaited<ReturnType<typeof sendPriceRequest>>;

  it("catalogue : fournisseurs qui vendent chaque produit, proposés seuls", async () => {
    const c = await priceRequestCatalog(A.ctx, est);
    expect(c.items.find((i) => i.itemId === boeuf)).toMatchObject({ packSize: "5.0000", supplierIds: [s1] });
    expect(c.suppliers.find((s) => s.id === s2)).toMatchObject({ items: 1 });
    await expect(priceRequestCatalog({ ...A.ctx, role: "viewer" }, est)).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("création numérotée, contrôles, envoi avec un lien par fournisseur", async () => {
    const base = { establishmentId: est, replyBy: "2026-12-03", neededBy: "2026-12-05", lines: [{ itemId: carotte, amount: "10" }, { itemId: boeuf, amount: "2" }], supplierIds: [s1, s2] };
    await expect(createPriceRequest(A.ctx, { ...base, supplierIds: [] }, TODAY)).rejects.toThrow(/au moins un fournisseur/);
    await expect(createPriceRequest(A.ctx, { ...base, lines: [{ itemId: carotte, amount: "0" }] }, TODAY)).rejects.toThrow(/au moins un produit/);
    await expect(createPriceRequest(A.ctx, { ...base, replyBy: "2026-11-30" }, TODAY)).rejects.toThrow(/passée/);
    await expect(createPriceRequest(B.ctx, base, TODAY)).rejects.toBeInstanceOf(PermissionDeniedError);
    id = await createPriceRequest(A.ctx, base, TODAY);
    const d = await getPriceRequest(A.ctx, id);
    expect(d.request).toMatchObject({ number: "DP-2026-0001", status: "brouillon" });
    expect(d.lines.map((l) => [l.label, l.amount, l.packLabel])).toEqual([["Carotte", "10.0000", null], ["Bœuf", "2.0000", "Carton"]]);
    links = await sendPriceRequest(A.ctx, id, "https://altair.test", { email: true });
    expect(links).toHaveLength(2);
    expect(links.every((l) => !l.emailed)).toBe(true); // aucune boîte d'envoi active : e-mail prérempli seulement
    expect(links.find((l) => l.supplierId === s1)!.mailto).toMatch(/^mailto:un@example\.test\?subject=Demande%20de%20prix%20DP-2026-0001/);
    expect(links.find((l) => l.supplierId === s2)!.mailto).toBeNull();
    await expect(sendPriceRequest(A.ctx, id, "https://altair.test", { email: false })).rejects.toThrow(PriceRequestError);
    const rs = await db.select().from(schema.priceRequestSuppliers).where(eq(schema.priceRequestSuppliers.requestId, id));
    expect(rs.every((r) => r.tokenHash && !links.some((l) => l.link.includes(r.tokenHash!)))).toBe(true); // empreinte seule
  });

  it("le fournisseur voit sa demande et répond en ligne ; l'acheteur saisit une réponse reçue par téléphone", async () => {
    const t1 = token(links.find((l) => l.supplierId === s1)!.link);
    const view = await publicPriceRequest(t1);
    expect(view).toMatchObject({ restaurant: "Bistrot Achats", supplier: "Grossiste Un", number: "DP-2026-0001", open: true, answeredAt: null });
    expect(view.lines.map((l) => l.quantity)).toEqual(["10", "10"]);
    const [lc, lb] = view.lines;
    await expect(answerPriceRequest(t1, { name: "M", prices: {} })).rejects.toThrow(/votre nom/);
    await expect(answerPriceRequest(t1, { name: "Marc", prices: { [lc!.id]: "abc" } })).rejects.toThrow(/Prix invalide/);
    await answerPriceRequest(t1, { name: "Marc Un", prices: { [lc!.id]: "2,00", [lb!.id]: "18" } });
    expect((await publicPriceRequest(t1)).lines.map((l) => l.unitPriceHt)).toEqual(["2.000000", "18.000000"]);
    await recordPriceAnswer(A.ctx, id, s2, { [lc!.id]: "1,80", [lb!.id]: "" });
    await expect(recordPriceAnswer(A.ctx, id, s3, { [lc!.id]: "1" })).rejects.toThrow(/non consulté/);
    await expect(publicPriceRequest("faux")).rejects.toThrow(/plus valable/);
    const bell = await db.select().from(schema.notifications).where(and(eq(schema.notifications.organizationId, A.org.id), eq(schema.notifications.kind, "demande_prix_reponse")));
    expect(bell[0]).toMatchObject({ userId: A.userId, title: "Grossiste Un a répondu à la demande de prix DP-2026-0001" });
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

  it("nouveau lien et fournisseur ajouté ; cloisonnement", async () => {
    await addPriceRequestSupplier(A.ctx, id, s3);
    await expect(addPriceRequestSupplier(A.ctx, id, s3)).rejects.toThrow(/déjà consulté/);
    const old = token(links.find((l) => l.supplierId === s2)!.link);
    const fresh = await supplierLink(A.ctx, id, s2, "https://altair.test", { email: false });
    await expect(publicPriceRequest(old)).rejects.toThrow(/plus valable/);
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
    expect(o1.order).toMatchObject({ status: "draft", linesHt: "180.0000", deliveryFeeHt: "10.0000", totalHt: "190.0000", priceRequestId: id });
    expect(o1.lines.map((l) => [l.line.packs, l.line.quantity, l.line.unitPriceHt])).toEqual([["2.0000", "10.0000", "18.000000"]]);
    const o2 = orders.find((o) => o!.order.supplierId === s2)!;
    expect(o2.order.totalHt).toBe("18.0000");
    const offers = await db.select().from(schema.supplierOffers).where(eq(schema.supplierOffers.organizationId, A.org.id));
    expect(offers.map((o) => [o.supplierId === s1 ? "s1" : "s2", o.itemId === boeuf ? "boeuf" : "carotte", o.priceHt, o.source]).sort()).toEqual([
      ["s1", "boeuf", "18.000000", "demande_prix"], ["s1", "carotte", "2.000000", "demande_prix"], ["s2", "carotte", "1.800000", "demande_prix"]]);
    expect((await getPriceRequest(A.ctx, id)).request.status).toBe("attribuee");
    await expect(publicPriceRequest(t1)).rejects.toThrow(/plus valable/);
    await expect(awardPriceRequest(A.ctx, id, { plan: "par_ligne", expectedDate: "2026-12-05" }, TODAY)).rejects.toThrow(/envoyée/);
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "price_request.award")));
    expect(audit).toHaveLength(1);
  });

  it("annulation : les liens cessent de fonctionner", async () => {
    const id2 = await createPriceRequest(A.ctx, { establishmentId: est, replyBy: "2026-12-03", lines: [{ itemId: carotte, amount: "5" }], supplierIds: [s2] }, TODAY);
    const [l] = await sendPriceRequest(A.ctx, id2, "https://altair.test", { email: false });
    await cancelPriceRequest(A.ctx, id2);
    await expect(publicPriceRequest(token(l!.link))).rejects.toThrow(/plus valable/);
    await expect(awardPriceRequest(A.ctx, id2, { plan: "un_fournisseur", expectedDate: "2026-12-05" }, TODAY)).rejects.toThrow(/envoyée/);
    expect((await getPriceRequest(A.ctx, id2)).request.number).toBe("DP-2026-0002");
  });
});
