import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { orderControlBoard } from "@/lib/services/purchasing/order-control";
import { invoiceBoard, invoiceTotals } from "@/lib/services/finance/invoice-board";
import { syncInvoiceFiles } from "@/lib/services/finance/pennylane-synchro";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { eq } from "drizzle-orm";
import { Client } from "pg";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { addDays } from "@/lib/finance";
import { makeTenant, resetTestDatabase } from "./helpers";

// Finance lot 1 : factures Pennylane fictives posées directement (aucun appel réseau, Pennylane en lecture seule).
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, maree: string, cave: string, saumon: string, vin: string, poMaree: string, poCave: string;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const D5 = addDays(TODAY, -5),
  D3 = addDays(TODAY, -3);
const period = { from: addDays(TODAY, -30), to: TODAY };

async function received(supplierId: string, itemId: string, amount: string, price: string, date: string) {
  const po = (await createOrder(A.ctx, { establishmentId: est, supplierId, expectedDate: date })).id;
  await saveOrderDraft(A.ctx, po, { expectedDate: date, lines: [{ itemId, amount, unitPriceHt: price }] });
  await sendOrder(A.ctx, po);
  const o = (await getOrder(A.ctx, po))!;
  await receiveOrder(A.ctx, po, {
    receivedDate: date,
    lines: o.lines.map((l) => ({
      lineId: l.line.id,
      receivedQuantity: l.line.quantity,
      receivedUnitPriceHt: l.line.unitPriceHt,
    })),
  });
  return po;
}
const invoice = (externalId: string, v: Partial<typeof schema.pennylaneRecords.$inferInsert>) =>
  db
    .insert(schema.pennylaneRecords)
    .values({ organizationId: A.org.id, establishmentId: est, kind: "supplier_invoice", externalId, ...v });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Factures");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Factures SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Factures Paris" })).id;
  maree = (await createSupplier(A.ctx, { name: "Marée Durand", minOrderHt: "100" })).id;
  cave = (await createSupplier(A.ctx, { name: "Cave Martin" })).id;
  saumon = (
    await createProduct(A.ctx, {
      name: "Saumon frais",
      unit: "kg",
      category: "food",
      defaultSupplierId: maree,
      catalogPriceHt: "20",
    })
  ).id;
  vin = (
    await createProduct(A.ctx, {
      name: "Côtes du Rhône",
      unit: "bouteille",
      category: "beverage",
      defaultSupplierId: cave,
      catalogPriceHt: "6",
    })
  ).id;
  poMaree = await received(maree, saumon, "10", "20", D5);
  poCave = await received(cave, vin, "12", "6", D3);
  // Marée : prix juste, mais 12 € de port alors que la commande (200 €) dépasse le franco (100 €).
  await invoice("m-1", {
    number: "MD-1",
    thirdParty: "MAREE DURAND",
    date: D5,
    amount: "225.66",
    deliveryFeeHt: "12",
    lines: [
      {
        label: "Saumon frais",
        reference: null,
        quantity: "10",
        unit: "kg",
        unitPriceHt: "20",
        lineHt: "200",
        vatRate: "5.5",
      },
    ],
  });
  // Cave : Pennylane sans quantités, lignes lues dans le fichier de la facture (Factur-X) : conforme.
  await invoice("c-1", {
    number: "CM-7",
    thirdParty: "Cave Martin",
    date: D3,
    amount: "86.40",
    fileSource: "facturx",
    lines: [
      { label: "Vins", reference: null, quantity: null, unit: null, unitPriceHt: null, lineHt: "72", vatRate: "20" },
    ],
    fileLines: [
      {
        label: "Côtes du Rhône",
        reference: null,
        quantity: "12",
        unit: "bouteille",
        unitPriceHt: "6",
        lineHt: "72",
        vatRate: "20",
      },
    ],
  });
  // Fournisseur sans commande ALTAIR, reçu deux fois sous le même numéro.
  await invoice("e-1", { number: "EDF-9", thirdParty: "EDF", date: addDays(TODAY, -10), amount: "310.00" });
  await invoice("e-2", { number: "EDF 9", thirdParty: "EDF", date: addDays(TODAY, -8), amount: "310.00" });
  // Avoir (montant négatif) : pas une facture à contrôler.
  await invoice("a-1", { number: "AV-1", thirdParty: "Cave Martin", date: D3, amount: "-10.00" });
});
afterAll(async () => {
  await pool.end();
});

describe("Finance › Factures : chaque facture Pennylane reliée à sa commande", () => {
  it("écart (port malgré le franco), conforme grâce au fichier, sans commande, doublon ; totaux", async () => {
    const { rows } = await invoiceBoard(A.ctx, [est], period);
    const by = (n: string) => rows.find((r) => r.number === n)!;
    expect(rows.map((r) => r.number).sort()).toEqual(["CM-7", "EDF 9", "EDF-9", "MD-1"]);
    expect([by("MD-1").state, by("MD-1").gapHt!.toFixed(), by("MD-1").order!.id]).toEqual(["ecart", "12.00", poMaree]);
    expect(by("MD-1").reason).toMatch(/frais de port/i);
    expect([by("CM-7").state, by("CM-7").order!.id]).toEqual(["conforme", poCave]);
    expect(by("EDF-9").state).toBe("sans_commande");
    expect([by("EDF 9").state, by("EDF 9").duplicateOf]).toEqual(["doublon", by("EDF-9").id]);
    // Ce qui demande une action d'abord.
    expect(rows[0]!.state).toBe("ecart");
    const t = invoiceTotals(rows);
    expect([t.toRecover.toFixed(), t.ecart, t.sansCommande, t.conforme, t.total]).toEqual(["12.00", 2, 1, 1, 4]);
  });

  it("tableau de contrôle : lignes des commandes lues une seule fois, montants et facture de la bonne commande", async () => {
    const read = vi.spyOn(Client.prototype, "query");
    const { rows } = await orderControlBoard(A.ctx, [est], period);
    const sql = read.mock.calls.map((c) => JSON.stringify((c as unknown[])[0]));
    read.mockRestore();
    expect(sql.length).toBeGreaterThan(3);
    expect(sql.filter((q) => /from \\?"purchase_order_lines/.test(q))).toHaveLength(1);
    const by = (id: string) => rows.find((r) => r.orderId === id)!;
    expect([by(poMaree).orderedHt.toFixed(), by(poMaree).receivedHt!.toFixed()]).toEqual(["200.00", "200.00"]);
    expect([by(poCave).orderedHt.toFixed(), by(poCave).receivedHt!.toFixed()]).toEqual(["72.00", "72.00"]);
    expect([by(poMaree).invoice.number, by(poCave).invoice.number]).toEqual(["MD-1", "CM-7"]);
  });

  it("fichier de la facture lu quand Pennylane n'a pas les quantités ; lien expiré noté « erreur », facture sans fichier « absent »", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([595, 842]);
    ["Saumon frais 10 kg 20,00 200,00", "Frais de port 12,00"].forEach((t, i) =>
      page.drawText(t, { x: 40, y: 800 - i * 20, size: 11, font }),
    );
    const pdf = await doc.save();
    const noQty = [
      {
        label: "Poissons",
        reference: null,
        quantity: null,
        unit: null,
        unitPriceHt: null,
        lineHt: "200",
        vatRate: "5.5",
      },
    ];
    const [ok] = await invoice("f-1", {
      number: "MD-2",
      thirdParty: "MAREE DURAND",
      date: TODAY,
      amount: "211.00",
      lines: noQty,
      raw: { public_file_url: "https://example.invalid/ok.pdf" },
    }).returning();
    const [ko] = await invoice("f-2", {
      number: "MD-3",
      thirdParty: "MAREE DURAND",
      date: TODAY,
      amount: "211.00",
      lines: noQty,
      raw: { public_file_url: "https://example.invalid/expire.pdf" },
    }).returning();
    const [none] = await invoice("f-3", {
      number: "MD-4",
      thirdParty: "MAREE DURAND",
      date: TODAY,
      amount: "211.00",
      lines: noQty,
      raw: {},
    }).returning();
    const urls: string[] = [];
    const r = await syncInvoiceFiles(A.org.id, est, db, async (url) => {
      urls.push(url);
      return url.endsWith("ok.pdf") ? pdf : null;
    });
    expect(r.read).toBe(1);
    const get = async (id: string) =>
      (await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, id)))[0]!;
    const a = await get(ok!.id);
    expect([a.fileSource, a.fileLines?.[0]?.quantity, a.fileLines?.[0]?.unitPriceHt, a.deliveryFeeHt]).toEqual([
      "pdf_texte",
      "10",
      "20",
      "12.0000",
    ]);
    expect((await get(ko!.id)).fileSource).toBe("erreur");
    expect((await get(none!.id)).fileSource).toBe("absent");
    // Déjà lue : pas retéléchargée ; le lien expiré est réessayé (Pennylane donne un nouveau lien à chaque liste).
    urls.length = 0;
    await syncInvoiceFiles(A.org.id, est, db, async (url) => {
      urls.push(url);
      return pdf;
    });
    expect(urls).toEqual(["https://example.invalid/expire.pdf"]);
    expect((await get(ko!.id)).fileSource).toBe("pdf_texte");
    await db
      .delete(schema.pennylaneRecords)
      .where(eq(schema.pennylaneRecords.organizationId, A.org.id))
      .catch(() => undefined);
  });

  it("droits et isolation : un autre compte ne voit rien, un rôle sans Finance est refusé", async () => {
    expect((await invoiceBoard(B.ctx, [est], period)).rows).toEqual([]);
    await expect(
      invoiceBoard({ ...A.ctx, role: "director", permissions: new Set(["purchases.view"] as const) }, [est], period),
    ).rejects.toThrow(PermissionDeniedError);
  });
});
