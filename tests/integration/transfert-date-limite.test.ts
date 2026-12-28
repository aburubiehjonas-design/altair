import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { D, addDays } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { searchLot } from "@/lib/services/haccp/haccp-lot-search";
import { addExpiryLot, expiryAlerts, listExpiryLots } from "@/lib/services/haccp/stock-expiry";
import { datesToFollow } from "@/lib/services/haccp/stock-expiry-transfer";
import { createProduct } from "@/lib/services/purchasing/products";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { cancelTransfer, createTransfer, getTransfer } from "@/lib/services/purchasing/stock-transfers";
import { parisDate } from "@/lib/team/clock";
import { makeTenant, resetTestDatabase } from "./helpers";

// C01-392 : la date limite et le n° de lot suivent un produit envoyé dans un autre restaurant. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>, P: string, L: string, sup: string;
const J = (n: number) => addDays(parisDate(new Date()), n);

async function produit(name: string, quantity: string) {
  const id = (await createProduct(A.ctx, { name, unit: "kg", category: "food" })).id;
  await createInvoice(A.ctx, {
    establishmentId: P,
    supplierId: sup,
    invoiceNumber: `F-${name}`,
    invoiceDate: J(-3),
    lines: [
      {
        label: name,
        category: "food",
        quantity,
        unit: "kg",
        unitPriceHt: "2.00",
        vatRate: "5,5",
        trackPrice: true,
      },
    ],
  });
  return id;
}
const lot = (itemId: string, lotNumber: string, quantity: string, expiresOn = J(2)) =>
  addExpiryLot(A.ctx, { establishmentId: P, itemId, kind: "dlc", expiresOn, receivedOn: J(-3), quantity, lotNumber });
const envoyer = (itemId: string, quantity: string) =>
  createTransfer(A.ctx, {
    fromEstablishmentId: P,
    toEstablishmentId: L,
    transferDate: J(0),
    allowBeyondStock: true,
    lines: [{ itemId, quantity, unit: "kg" }],
  });
const arrives = async (itemId: string) =>
  (await listExpiryLots(A.ctx, L)).rows.filter((r) => r.item.id === itemId).map((r) => r.lot);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Dates envoyées");
  const co = await createCompany(A.ctx, { legalName: "Dates SAS" });
  P = (await createEstablishment(A.ctx, { companyId: co.id, name: "Paris" })).id;
  L = (await createEstablishment(A.ctx, { companyId: co.id, name: "Lyon" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie" })).id;
});
afterAll(() => pool.end());

describe("dates limites d'un transfert", () => {
  it("un seul lot en stock : sa DLC prévient à l'arrivée, et la recherche de lot l'y retrouve", async () => {
    const creme = await produit("Crème", "10");
    await lot(creme, "L-392", "10");
    const t = await envoyer(creme, "4");
    expect(await arrives(creme)).toMatchObject([
      { kind: "dlc", expiresOn: J(2), receivedOn: J(0), lotNumber: "L-392", quantity: "4.0000" },
    ]);
    expect((await expiryAlerts(A.ctx, L)).map((r) => r.item.id)).toContain(creme);
    expect((await searchLot(A.ctx, [P, L], "L-392")).sites).toEqual(["Lyon", "Paris"]);
    const vu = (await getTransfer(A.ctx, t.id))!.dates;
    expect(vu).toMatchObject({ followed: [{ itemId: creme, lotNumber: "L-392" }], toNote: [] });
    // Annulé : le lot de l'arrivée est clos « saisie erronée », celui du départ reste ouvert.
    await cancelTransfer(A.ctx, t.id, "Erreur de saisie");
    expect(await arrives(creme)).toEqual([]);
    const S = schema.stockExpiryLots;
    const [clos] = await db
      .select()
      .from(S)
      .where(and(eq(S.itemId, creme), eq(S.establishmentId, L)));
    expect(clos!.closedReason).toBe("erreur");
    expect((await listExpiryLots(A.ctx, P)).rows.map((r) => r.item.id)).toContain(creme);
    expect((await getTransfer(A.ctx, t.id))!.dates).toEqual({ followed: [], toNote: [] });
  });

  it("deux dates en stock : rien n'est deviné, la date reste à noter jusqu'à sa saisie", async () => {
    const lait = await produit("Lait", "10");
    await lot(lait, "A-1", "5");
    await lot(lait, "A-2", "5", J(6));
    const t = await envoyer(lait, "2");
    expect(await arrives(lait)).toEqual([]);
    expect((await getTransfer(A.ctx, t.id))!.dates).toEqual({ followed: [], toNote: [lait] });
    await addExpiryLot(A.ctx, {
      establishmentId: L,
      itemId: lait,
      kind: "dlc",
      expiresOn: J(6),
      receivedOn: J(0),
      quantity: "2",
      lotNumber: "A-2",
    });
    expect((await getTransfer(A.ctx, t.id))!.dates.toNote).toEqual([]);
  });

  it("produit sans date suivie : rien n'est demandé", async () => {
    const riz = await produit("Riz", "10");
    const t = await envoyer(riz, "1");
    expect((await getTransfer(A.ctx, t.id))!.dates).toEqual({ followed: [], toNote: [] });
  });
});

describe("lot envoyé, règle", () => {
  const row = (lotNumber: string, quantity: string, remaining: string | null) =>
    ({
      lot: { itemId: "i", kind: "dlc", expiresOn: "2027-01-05", lotNumber, quantity },
      remaining: remaining === null ? null : new D(remaining),
    }) as Parameters<typeof datesToFollow>[0][number];
  const dire = (rows: ReturnType<typeof row>[], envoi: string, stock: string | null) => {
    const r = datesToFollow(
      rows,
      [{ itemId: "i", quantity: new D(envoi) }],
      new Map([["i", stock && new D(stock)]]) as never,
    );
    return r.follow.length ? "suit" : r.toNote.length ? "à noter" : "rien";
  };
  it.each([
    ["un lot, tout le stock", [row("A", "5", "5")], "5", "5", "suit"],
    ["stock inconnu", [row("A", "5", null)], "2", null, "suit"],
    ["ancien lot épuisé à côté", [row("A", "5", "0"), row("B", "5", "3")], "2", "3", "suit"],
    ["même lot noté deux fois", [row("A", "5", "5"), row("A", "5", "5")], "8", "10", "suit"],
    ["deux lots encore là", [row("A", "5", "1"), row("B", "5", "5")], "2", "6", "à noter"],
    ["du stock sans date à côté", [row("A", "5", "5")], "2", "9", "à noter"],
    ["plus que le lot", [row("A", "5", "5")], "6", "5", "à noter"],
    ["lot épuisé seul", [row("A", "5", "0")], "2", "0", "rien"],
  ])("%s", (_n, rows, envoi, stock, attendu) => {
    expect(dire(rows, envoi, stock)).toBe(attendu);
  });
});
