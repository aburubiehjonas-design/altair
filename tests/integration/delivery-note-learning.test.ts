import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { listItems } from "@/lib/services/purchasing/stock";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { deliveryNoteControl, scanDeliveryNote } from "@/lib/services/purchasing/supplier-control";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives ; lecture du bon simulée (transport OCR « mock »), aucun appel réseau.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, items: Awaited<ReturnType<typeof listItems>>;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ocr = (text: string) => new Uint8Array([...PNG, ...Buffer.from(`ALTAIR-OCR:${text}`, "utf8")]);
const id = (n: string) => items.find((i) => i.name === n)!.id;
const item = async (n: string) =>
  (
    await db
      .select()
      .from(schema.purchaseItems)
      .where(eq(schema.purchaseItems.id, id(n)))
  )[0]!;

async function order() {
  const po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: TODAY })).id;
  await saveOrderDraft(A.ctx, po, {
    expectedDate: TODAY,
    lines: [
      { itemId: id("Crème liquide 35%"), amount: "6", unitPriceHt: "4.10" },
      { itemId: id("Beurre doux"), amount: "2", unitPriceHt: "8.00" },
      { itemId: id("Lait entier"), amount: "12", unitPriceHt: "1.05" },
    ],
  });
  await sendOrder(A.ctx, po);
  return po;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Crèmerie");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Crèmerie SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Crèmerie Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Laiterie Démo" })).id;
  const l = (label: string, price: string) => ({
    label,
    category: "food" as const,
    quantity: "1",
    unit: "pièce" as const,
    unitPriceHt: price,
    vatRate: "5,5",
    trackPrice: true,
  });
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "L-0",
    invoiceDate: "2026-11-02",
    lines: [l("Crème liquide 35%", "4.10"), l("Beurre doux", "8.00"), l("Lait entier", "1.05")],
  });
  items = await listItems(A.ctx);
  // Un code-barres déjà connu reste tel quel.
  await db
    .update(schema.purchaseItems)
    .set({ barcode: "3760000000031" })
    .where(eq(schema.purchaseItems.id, id("Beurre doux")));
});
afterAll(async () => {
  await pool.end();
});

describe("Références apprises à la lecture d'un bon de livraison", () => {
  it("code-barres et référence fournisseur enregistrés sur la fiche ; le bon suivant est reconnu par sa référence", async () => {
    const po = await order();
    const r = await scanDeliveryNote(
      A.ctx,
      po,
      ocr(
        "Laiterie Démo\nBON DE LIVRAISON N° BL-881\n" +
          "3760000000017 Crème liquide 35% 6 pce 4,10 24,60\nLAI42 Lait entier 12 pce 1,05 12,60\n3760000000024 Beurre doux 2 pce 8,00 16,00\nTotal HT 53,20",
      ),
    );
    expect(r.status).toBe("lu");
    expect((await item("Crème liquide 35%")).barcode).toBe("3760000000017");
    expect((await item("Beurre doux")).barcode).toBe("3760000000031");
    // Une seule lecture ne suffit pas pour une référence sans clé de contrôle (C03-159).
    expect((await item("Lait entier")).supplierRef).toBeNull();
    const c = await deliveryNoteControl(A.ctx, po);
    expect(c.scan!.extracted!.learned!.map((x) => [x.name, x.kind, x.code]).sort()).toEqual([
      ["Crème liquide 35%", "barcode", "3760000000017"],
    ]);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "purchase_item.references_learned"),
        ),
      );
    expect(audit).toBeDefined();

    // Bon suivant : libellé méconnaissable, mais le code-barres appris suffit.
    const po2 = await order();
    await scanDeliveryNote(
      A.ctx,
      po2,
      ocr("BON DE LIVRAISON N° BL-882\n3760000000017 CR LIQ UHT 6 pce 4,10 24,60\nTotal HT 24,60"),
    );
    const c2 = await deliveryNoteControl(A.ctx, po2);
    const creme = c2.match!.lines.find((x) => x.expected?.name === "Crème liquide 35%")!;
    expect(creme.doc?.label).toBe("CR LIQ UHT");
    expect(creme.score).toBeGreaterThan(1);
    expect(c2.scan!.extracted!.learned ?? []).toEqual([]);
  });

  it("référence fournisseur : apprise quand un deuxième bon la confirme, jamais si la lecture diffère (C03-159)", async () => {
    // « LAI42 » a été lu sur le premier bon ; celui-ci est mal lu (« LAl42 » en « LA142 »), le suivant confirme.
    const wrong = await order();
    await scanDeliveryNote(A.ctx, wrong, ocr("LA142 Lait entier 12 pce 1,05 12,60"));
    expect((await item("Lait entier")).supplierRef).toBeNull();
    const again = await order();
    await scanDeliveryNote(A.ctx, again, ocr("LAI42 Lait entier 12 pce 1,05 12,60"));
    expect((await item("Lait entier")).supplierRef).toBe("LAI42");
    const c = await deliveryNoteControl(A.ctx, again);
    expect(c.scan!.extracted!.learned!.map((x) => [x.name, x.kind, x.code])).toEqual([
      ["Lait entier", "supplier_ref", "LAI42"],
    ]);
  });

  it("fiche d'un autre fournisseur habituel : sa référence n'est pas remplacée par celle d'un autre", async () => {
    const other = (await createSupplier(A.ctx, { name: "Grossiste Démo" })).id;
    await db
      .update(schema.purchaseItems)
      .set({ defaultSupplierId: other, supplierRef: null })
      .where(eq(schema.purchaseItems.id, id("Lait entier")));
    const po = await order();
    await scanDeliveryNote(A.ctx, po, ocr("LAI99 Lait entier 12 pce 1,05 12,60"));
    expect((await item("Lait entier")).supplierRef).toBeNull();
  });

  it("autre organisation : aucun accès à la commande, rien appris", async () => {
    const po = await order();
    await expect(scanDeliveryNote(B.ctx, po, ocr("3760000000024 Lait entier 12 pce 1,05 12,60"))).rejects.toThrow();
    expect((await item("Lait entier")).barcode).toBeNull();
  });
});
