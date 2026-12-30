import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { createCreditRequest, markCreditRequestSent } from "@/lib/services/finance/credit-requests";
import { suggestionsFromOrder } from "@/lib/services/finance/credit-requests-propositions";
import { remindCreditRequest } from "@/lib/services/finance/credit-auto";
import { recordCreditReceipt } from "@/lib/services/finance/credit-receipts";
import { saveMailSettings } from "@/lib/services/core/mail";
import {
  boardTotals,
  controlStatus,
  orderControlBoard,
  pendingCredits,
  recoveredCredits,
} from "@/lib/services/purchasing/order-control";
import { pennylaneInvoiceControl } from "@/lib/services/purchasing/supplier-control-factures";
import { supplierGaps } from "@/lib/services/purchasing/supplier-control-ecarts";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { addDays, Money } from "@/lib/finance";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement ; facture Pennylane posée directement (aucun appel réseau, Pennylane en lecture seule).
let A: Awaited<ReturnType<typeof makeTenant>>,
  B: Awaited<ReturnType<typeof makeTenant>>,
  V: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, saumon: string, beurre: string, po1: string, po2: string;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const D2 = addDays(TODAY, -2);
const period = { from: addDays(TODAY, -30), to: TODAY };

async function order(date: string, receive: boolean) {
  const po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: date })).id;
  await saveOrderDraft(A.ctx, po, {
    expectedDate: date,
    lines: [
      { itemId: saumon, amount: "10", unitPriceHt: "20" },
      { itemId: beurre, amount: "5", unitPriceHt: "8" },
    ],
  });
  await sendOrder(A.ctx, po);
  if (receive) {
    const o = (await getOrder(A.ctx, po))!;
    await receiveOrder(A.ctx, po, {
      receivedDate: date,
      lines: o.lines.map((l) => ({
        lineId: l.line.id,
        receivedQuantity: l.line.quantity,
        receivedUnitPriceHt: l.line.unitPriceHt,
      })),
    });
  }
  return po;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Controle");
  B = await makeTenant("Voisin");
  V = await makeTenant("Controle", "viewer");
  await db
    .update(schema.memberships)
    .set({ organizationId: A.ctx.organizationId })
    .where(eq(schema.memberships.userId, V.userId));
  V.ctx.organizationId = A.ctx.organizationId;
  const co = await createCompany(A.ctx, { legalName: "Contrôle SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Contrôle Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Marée Durand", email: "avoirs@maree.example" })).id;
  saumon = (
    await createProduct(A.ctx, {
      name: "Saumon frais",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "20",
    })
  ).id;
  beurre = (
    await createProduct(A.ctx, {
      name: "Beurre doux",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "8",
    })
  ).id;
  po1 = await order(D2, true);
  po2 = await order(TODAY, false);
  // Facture Pennylane : saumon facturé 21 € au lieu de 20 (+10 €), beurre 7,50 € au lieu de 8 (−2,50 €, ne compense pas).
  await db.insert(schema.pennylaneRecords).values({
    organizationId: A.org.id,
    establishmentId: est,
    kind: "supplier_invoice",
    externalId: "inv-1",
    number: "MD-501",
    thirdParty: "MAREE DURAND",
    date: D2,
    amount: "259.32",
    lines: [
      {
        label: "Saumon frais",
        reference: null,
        quantity: "10",
        unit: "kg",
        unitPriceHt: "21",
        lineHt: "210",
        vatRate: "5.5",
      },
      {
        label: "Beurre doux",
        reference: null,
        quantity: "5",
        unit: "kg",
        unitPriceHt: "7.5",
        lineHt: "37.5",
        vatRate: "5.5",
      },
    ],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Contrôle des commandes : commande, bon de livraison, facture Pennylane", () => {
  it("écart facture ligne à ligne, statuts et totaux ; ce qui manque est dit, jamais 0", async () => {
    const { rows, truncated } = await orderControlBoard(V.ctx, [est], period);
    expect(truncated).toBe(false);
    const r1 = rows.find((r) => r.orderId === po1)!,
      r2 = rows.find((r) => r.orderId === po2)!;
    expect([r1.orderedHt.toFixed(), r1.receivedHt!.toFixed()]).toEqual(["240.00", "240.00"]);
    expect([r1.invoice.state, r1.invoice.number, r1.invoice.status, r1.invoice.gapHt!.toFixed(), r1.gapSource]).toEqual(
      ["compare", "MD-501", "ecart", "10.00", "facture"],
    );
    expect([r1.bl.state, r1.bl.gapHt]).toEqual(["absent", null]);
    expect(r1.status).toBe("ecart");
    expect(r1.missing).toContain("bon de livraison non photographié");
    expect(r2.receivedHt).toBeNull();
    expect(r2.status).toBe("a_completer");
    expect(r2.missing).toContain("réception à valider");
    // La facture MD-501 n'est rattachée qu'à la commande reçue, jamais à deux commandes.
    expect([r2.invoice.state, r2.invoice.number]).toEqual(["aucune_facture", null]);
    const t = boardTotals(rows);
    expect([t.toRecover.toFixed(), t.counts.ecart, t.counts.a_completer]).toEqual(["10.00", 1, 1]);
    // Isolation : un autre compte ne voit rien, même avec l'identifiant de l'établissement.
    expect((await orderControlBoard(B.ctx, [est], period)).rows).toEqual([]);
    // L'argent payé en trop se réclame depuis l'accueil, avec le montant de cette page (C08-214).
    const gaps = async (ctx: typeof A.ctx) =>
      (await homeTodo(ctx, ["achats"])).tasks.filter((x) => x.key === "achats-ecarts");
    expect((await gaps(A.ctx)).map((x) => [x.title, x.detail.replace(/\s/g, " "), x.href])).toEqual([
      [
        "Écart à réclamer : Marée Durand",
        `10,00 € HT payés en trop · ${r1.orderNumber}`,
        `/achats/controle?e=${est}&statut=ecart`,
      ],
    ]);
    expect(await gaps(V.ctx)).toEqual([]);
    expect(await gaps(B.ctx)).toEqual([]);
  });

  it("avoir demandé, en attente > 7 jours, relance en un clic, puis argent récupéré", async () => {
    const cr = await createCreditRequest(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      requestDate: D2,
      purchaseOrderId: po1,
      lines: [
        { itemId: saumon, label: "Saumon frais", unit: "kg", reason: "erreur_prix", quantity: "10", unitPriceHt: "1" },
      ],
    });
    expect((await orderControlBoard(A.ctx, [est], period)).rows.find((r) => r.orderId === po1)!.status).toBe("avoir");
    // Avoir demandé : l'écart n'est plus à réclamer.
    expect((await homeTodo(A.ctx, ["achats"])).tasks.map((x) => x.key)).not.toContain("achats-ecarts");
    await markCreditRequestSent(A.ctx, cr.id);
    expect(await pendingCredits(A.ctx, [est], TODAY)).toEqual([]);
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000);
    await db.update(schema.creditRequests).set({ sentAt: tenDaysAgo }).where(eq(schema.creditRequests.id, cr.id));
    const pending = await pendingCredits(A.ctx, [est], TODAY);
    expect(pending.map((p) => [p.number, p.status, p.totalHt.toFixed(), p.days >= 9, p.reminders])).toEqual([
      [cr.number, "sent", "10.00", true, 0],
    ]);

    await expect(remindCreditRequest(V.ctx, cr.id, "Le Bistrot")).rejects.toThrow(PermissionDeniedError);
    await expect(remindCreditRequest(B.ctx, cr.id, "Le Bistrot")).rejects.toThrow();
    expect(await remindCreditRequest(A.ctx, cr.id, "Le Bistrot")).toEqual({ emailed: false, reason: "sans_boite" });
    await saveMailSettings(
      A.ctx,
      { address: "resto@gmail.com", senderName: "Le Bistrot", appPassword: "abcdabcdabcdabcd" },
      "https://altair.test",
    );
    expect(await remindCreditRequest(A.ctx, cr.id, "Le Bistrot")).toEqual({
      emailed: true,
      to: "avoirs@maree.example",
    });
    const [m] = await db
      .select()
      .from(schema.emailOutbox)
      .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, "demande_avoir")));
    expect(m!.subject).toMatch(/^Relance : Demande d'avoir /);
    // C19-044 : deuxième relance, la date citée reste celle de la demande, pas celle de la première relance.
    const asked = tenDaysAgo.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
    expect(m!.text).toContain(`${cr.number} du ${asked}`);
    const relances = () =>
      db
        .select({ body: schema.emailOutbox.text })
        .from(schema.emailOutbox)
        .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, "demande_avoir")));
    // C12-396 : réponse perdue sur un réseau faible, bouton touché de nouveau : le fournisseur ne reçoit pas deux relances.
    expect((await remindCreditRequest(A.ctx, cr.id, "Le Bistrot")).emailed).toBe(true);
    expect(await relances()).toHaveLength(1);
    await db
      .update(schema.creditRequests)
      .set({ lastRemindedAt: new Date(Date.now() - 16 * 60_000) })
      .where(eq(schema.creditRequests.id, cr.id));
    await remindCreditRequest(A.ctx, cr.id, "Le Bistrot");
    const mails = await relances();
    expect(mails.map((x) => x.body.includes(`${cr.number} du ${asked}`))).toEqual([true, true]);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, cr.id), eq(schema.auditLog.action, "credit_request.remind")));
    expect(audit).toBeTruthy();
    // Le délai repart de la relance.
    expect(await pendingCredits(A.ctx, [est], TODAY)).toEqual([]);

    // Avoir reçu noté par le restaurant (audit Achats du 20/12/2026, AV-01) : il solde la demande de 10 € et compte une fois.
    await recordCreditReceipt(A.ctx, cr.id, { creditNoteNumber: "AV-10", creditNoteDate: TODAY, amountHt: "10" });
    const rec = await recoveredCredits(V.ctx, [est], period);
    expect([rec.total.toFixed(), rec.count]).toEqual(["10.00", 1]);
    const r1 = (await orderControlBoard(A.ctx, [est], period)).rows.find((r) => r.orderId === po1)!;
    expect([r1.status, r1.credits.creditedHt.toFixed()]).toEqual(["traite", "10.00"]);
    expect(boardTotals((await orderControlBoard(A.ctx, [est], period)).rows).toRecover.toFixed()).toBe("0.00");
  });

  it("avoir partiel : le reste se relance 7 jours après le dernier avoir reçu (C03-005)", async () => {
    const cr = await createCreditRequest(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      requestDate: addDays(TODAY, -30),
      lines: [
        { itemId: beurre, label: "Beurre doux", unit: "kg", reason: "manquant", quantity: "5", unitPriceHt: "8" },
      ],
    });
    await markCreditRequestSent(A.ctx, cr.id);
    const ago = (n: number) => new Date(Date.now() - n * 86_400_000);
    await db
      .update(schema.creditRequests)
      .set({ sentAt: ago(30) })
      .where(eq(schema.creditRequests.id, cr.id));
    await recordCreditReceipt(A.ctx, cr.id, { creditNoteNumber: "AV-P1", creditNoteDate: TODAY, amountHt: "15" });
    const mine = async () => (await pendingCredits(A.ctx, [est], TODAY)).filter((p) => p.id === cr.id);
    expect(await mine()).toEqual([]); // un avoir vient d'arriver : on laisse le temps au fournisseur
    await db
      .update(schema.creditRequestReceipts)
      .set({ createdAt: ago(12) })
      .where(eq(schema.creditRequestReceipts.requestId, cr.id));
    expect((await mine()).map((p) => [p.status, p.totalHt.toFixed(), p.days >= 11 && p.days <= 13])).toEqual([
      ["partial", "25.00", true],
    ]);
  });

  it("deuxième livraison sans facture : ni l'avoir ni la facture de l'autre commande ne lui sont attribués (C03-027)", async () => {
    const po3 = await order(TODAY, true);
    const alerts = async () => (await supplierGaps(A.ctx, [est])).filter((g) => g.source === "pennylane");
    expect((await pennylaneInvoiceControl(A.ctx, po1)).invoice?.number).toBe("MD-501");
    expect((await pennylaneInvoiceControl(A.ctx, po3)).state).toBe("aucune_facture");
    expect((await alerts()).map((g) => g.orderId)).toEqual([po1]);
    const s = (await suggestionsFromOrder(A.ctx, po3))!;
    expect(s.suggestions.filter((x) => x.reason === "erreur_prix")).toEqual([]);
    const [cn] = await db
      .insert(schema.pennylaneRecords)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId: "avoir-1",
        number: "AV-9",
        thirdParty: "MAREE DURAND",
        date: TODAY,
        amount: "-42.20",
        lines: [
          {
            label: "Saumon frais",
            reference: null,
            quantity: "2",
            unit: "kg",
            unitPriceHt: "20",
            lineHt: "40",
            vatRate: "5.5",
          },
        ],
      })
      .returning();
    expect((await pennylaneInvoiceControl(A.ctx, po3)).state).toBe("aucune_facture");
    await db.delete(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, cn!.id));
  });

  it("écart sur le bon de livraison mais facture conforme : rien à réclamer (C03-004)", () => {
    const row = (bl: string, invoice: string) =>
      controlStatus({
        orderStatus: "received",
        bl: { state: "lu", status: bl },
        invoice: { state: "compare", status: invoice },
        credits: { open: 0, creditedHt: Money.zero() },
        acknowledged: false,
      } as unknown as Parameters<typeof controlStatus>[0]).status;
    expect(row("ecart", "ok")).toBe("conforme");
    expect(row("ecart", "a_verifier")).toBe("ecart");
    expect(row("ok", "ecart")).toBe("ecart");
  });

  it("facture à vérifier sur une ligne : l'écart du bon garde son montant, sauf s'il est démenti par la facture (CMD-359)", async () => {
    const day = addDays(TODAY, -70); // Loin des autres commandes de ce fichier.
    const po = await order(day, true);
    const line = (label: string, quantity: string | null, price: string) => ({
      label,
      reference: null,
      quantity,
      unit: "kg",
      unitPriceHt: price,
      lineHt: String(Number(price) * (label === "Saumon frais" ? 10 : 5)),
      vatRate: "5.5",
    });
    const scan = {
      organizationId: A.org.id,
      establishmentId: est,
      orderId: po,
      content: Buffer.from("x"),
      mime: "image/png",
      size: 1,
      status: "lu" as const,
      createdBy: A.userId,
    };
    const extracted = (salmon: string, butter: string) =>
      ({
        supplierName: null,
        number: "BL-9",
        date: day,
        lines: [line("Saumon frais", "10", salmon), line("Beurre doux", "5", butter)],
        engine: "ocr",
      }) as unknown as typeof schema.deliveryNoteScans.$inferInsert.extracted;
    await db.insert(schema.deliveryNoteScans).values({ ...scan, extracted: extracted("22", "8") });
    // Facture : le beurre est au bon prix, la quantité du saumon est illisible.
    await db.insert(schema.pennylaneRecords).values({
      organizationId: A.org.id,
      establishmentId: est,
      kind: "supplier_invoice",
      externalId: "inv-359",
      number: "MD-359",
      thirdParty: "MAREE DURAND",
      date: day,
      amount: "270",
      lines: [line("Saumon frais", null, "22"), line("Beurre doux", "5", "8")],
    });
    const read = async () => {
      const r = (await orderControlBoard(A.ctx, [est], { from: day, to: day })).rows.find((x) => x.orderId === po)!;
      const g = (await supplierGaps(A.ctx, [est], day)).find((x) => x.orderId === po && x.source !== "pennylane");
      return [r.invoice.status, r.bl.status, r.status, r.gapHt!.toFixed(), r.gapSource, g?.overchargedHt.toFixed()];
    };
    expect(await read()).toEqual(["a_verifier", "ecart", "ecart", "20.00", "bon_de_livraison", "20.00"]);
    // Le bon annonçait le beurre plus cher, la facture le compte au prix commandé : rien n'a été payé en trop.
    await db
      .update(schema.deliveryNoteScans)
      .set({ extracted: extracted("20", "9") })
      .where(eq(schema.deliveryNoteScans.orderId, po));
    expect(await read()).toEqual(["a_verifier", "ecart", "a_completer", "0.00", "facture", "0.00"]);
  });

  it("demande d'avoir ouverte sans bon de livraison ni facture : « Avoir demandé », pas « à compléter » (C03-036)", () => {
    const row = (open: number) =>
      controlStatus({
        orderStatus: "received",
        bl: { state: "absent", status: null },
        invoice: { state: "non_connecte", status: null },
        credits: { open, creditedHt: Money.zero() },
        acknowledged: false,
      } as unknown as Parameters<typeof controlStatus>[0]).status;
    expect(row(1)).toBe("avoir");
    expect(row(0)).toBe("a_completer");
  });
});
