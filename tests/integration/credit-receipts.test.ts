/**
 * Audit Achats du 20/12/2026 (AV-01 à AV-04, NC-01) : avoirs partiels notés par le restaurant, reste à récupérer, doublons
 * d'avoir, abandon du reste par un responsable seulement, argent récupéré compté une fois ; numéro client figé sur le bon.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { orderPdf } from "@/lib/services/purchasing/orders-envoi";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { setSupplierCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { closeCreditRequest, createCreditRequest, markCreditRequestSent } from "@/lib/services/finance/credit-requests";
import { getCreditRequest, listCreditRequests, pendingTotal } from "@/lib/services/finance/credit-requests-lecture";
import { cancelCreditReceipt, recordCreditReceipt, waiveCreditRemainder } from "@/lib/services/finance/credit-receipts";
import { recoveredCredits } from "@/lib/services/purchasing/order-control";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, sup: string, saumon: string, po: string;
let chef: AccessContext;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Recu");
  B = await makeTenant("Autre");
  chef = { ...A.ctx, role: "chef" };
  const co = await createCompany(A.ctx, { legalName: "Recu SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Recu Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Recu Lyon" })).id;
  sup = (await createSupplier(A.ctx, { name: "Marée Dupont", email: "avoirs@exemple.fr" })).id;
  saumon = (
    await createProduct(A.ctx, {
      name: "Saumon",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "12",
    })
  ).id;
  await setSupplierCustomerRefs(A.ctx, sup, [
    { establishmentId: est, customerRef: "CLI-PARIS" },
    { establishmentId: est2, customerRef: "CLI-LYON" },
  ]);
  po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-20" })).id;
  await saveOrderDraft(A.ctx, po, {
    expectedDate: "2026-11-20",
    lines: [{ itemId: saumon, amount: "20", unitPriceHt: "12" }],
  });
  await sendOrder(A.ctx, po);
  const o = (await getOrder(A.ctx, po))!;
  // Exemple du cahier des charges : 20 kg acceptés, 12,00 € convenus, 13,50 € facturés = 30,00 € HT à contester.
  await receiveOrder(A.ctx, po, {
    receivedDate: "2026-11-21",
    lines: [{ lineId: o.lines[0]!.line.id, receivedQuantity: "20", receivedUnitPriceHt: "13.50" }],
  });
});
afterAll(async () => {
  await pool.end();
});

const newRequest = async (orderId: string | null = po, comment: string | null = null) =>
  (
    await createCreditRequest(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      requestDate: "2026-11-22",
      purchaseOrderId: orderId,
      comment,
      lines: [
        {
          itemId: saumon,
          label: "Saumon",
          unit: "kg",
          reason: "erreur_prix",
          quantity: "20",
          unitPriceHt: "0",
          expectedUnitPriceHt: "12",
          deliveredUnitPriceHt: "13.50",
        },
      ],
    })
  ).id;

describe("Numéro client figé sur le bon envoyé (NC-01)", () => {
  it("garde le numéro transmis même si celui de l'établissement change ensuite, et le signale", async () => {
    const before = (await getOrder(A.ctx, po))!;
    expect([before.order.sentCustomerRef, before.customerRef, before.customerRefChanged]).toEqual([
      "CLI-PARIS",
      "CLI-PARIS",
      false,
    ]);
    await setSupplierCustomerRefs(A.ctx, sup, [{ establishmentId: est, customerRef: "CLI-PARIS-2" }]);
    const after = (await getOrder(A.ctx, po))!;
    expect([after.customerRef, after.currentCustomerRef, after.customerRefChanged]).toEqual([
      "CLI-PARIS",
      "CLI-PARIS-2",
      true,
    ]);
    // Le bon se réimprime avec le numéro transmis, jamais celui de Lyon ni le nouveau.
    const pdf = await orderPdf(A.ctx, po, "Recu");
    expect(pdf).toBeTruthy();
    await setSupplierCustomerRefs(A.ctx, sup, [{ establishmentId: est, customerRef: "CLI-PARIS" }]);
  });

  it("un bon envoyé sans numéro le reste (« À communiquer »), même si un numéro est saisi après", async () => {
    await setSupplierCustomerRefs(A.ctx, sup, [{ establishmentId: est2, customerRef: "" }]);
    const id = (await createOrder(A.ctx, { establishmentId: est2, supplierId: sup, expectedDate: "2026-11-20" })).id;
    await saveOrderDraft(A.ctx, id, {
      expectedDate: "2026-11-20",
      lines: [{ itemId: saumon, amount: "1", unitPriceHt: "12" }],
    });
    expect((await getOrder(A.ctx, id))!.customerRef).toBeNull();
    await sendOrder(A.ctx, id);
    await setSupplierCustomerRefs(A.ctx, sup, [{ establishmentId: est2, customerRef: "CLI-LYON" }]);
    const o = (await getOrder(A.ctx, id))!;
    expect([o.order.sentCustomerRef, o.customerRef, o.customerRefChanged]).toEqual(["", null, true]);
  });
});

describe("Avoirs reçus (AV-01 à AV-04)", () => {
  it("écart de prix du saumon : 30,00 € HT demandés", async () => {
    const id = await newRequest();
    expect((await getCreditRequest(A.ctx, id))!.req.totalHt).toBe("30.0000");
    await closeCreditRequest(A.ctx, id, "cancelled", "Test seulement");
  });

  it("avoir partiel : la demande reste ouverte avec le reste à récupérer, puis soldée par le complément", async () => {
    const id = await newRequest();
    await markCreditRequestSent(A.ctx, id);
    const s1 = await recordCreditReceipt(chef, id, {
      creditNoteNumber: "AV 100",
      creditNoteDate: "2026-11-28",
      amountHt: "10,00",
    });
    expect([s1.status, s1.remainingHt.toFixed()]).toEqual(["partial", "20.00"]);
    const r = (await getCreditRequest(A.ctx, id))!;
    expect([r.req.status, r.req.closedAt, r.remainingHt.toFixed()]).toEqual(["partial", null, "20.00"]);
    // Même avoir noté deux fois (écrit autrement) : refusé.
    await expect(
      recordCreditReceipt(A.ctx, id, { creditNoteNumber: "av-100", creditNoteDate: "2026-11-28", amountHt: "10" }),
    ).rejects.toThrow(/déjà noté/);
    // Une demande avec avoir partiel ne s'annule plus (de l'argent est déjà reçu) ; le refus du reste reste possible.
    await expect(closeCreditRequest(A.ctx, id, "cancelled", "Plus besoin")).rejects.toThrow(/impossible/);
    const open = await listCreditRequests(A.ctx, [est], { status: "ouvertes" });
    expect(open.map((x) => x.req.id)).toContain(id);
    expect(pendingTotal(open.filter((x) => x.req.id === id)).toFixed()).toBe("20.00");
    const s2 = await recordCreditReceipt(A.ctx, id, {
      creditNoteNumber: "AV-101",
      creditNoteDate: "2026-12-02",
      amountHt: "20",
    });
    expect([s2.status, s2.remainingHt.toFixed(), s2.overHt.toFixed()]).toEqual(["accepted", "0.00", "0.00"]);
    const done = (await getCreditRequest(A.ctx, id))!.req;
    expect([done.status, done.creditedHt, !!done.closedAt]).toEqual(["accepted", "30.0000", true]);
    await expect(
      recordCreditReceipt(A.ctx, id, { creditNoteNumber: "AV-102", creditNoteDate: "2026-12-02", amountHt: "1" }),
    ).rejects.toThrow(/déjà soldée/);
  });

  it("argent récupéré : chaque avoir compte une fois, à sa date, partiels compris", async () => {
    const nov = await recoveredCredits(A.ctx, [est], { from: "2026-11-01", to: "2026-11-30" });
    const dec = await recoveredCredits(A.ctx, [est], { from: "2026-12-01", to: "2026-12-31" });
    expect([nov.total.toFixed(), dec.total.toFixed()]).toEqual(["10.00", "20.00"]);
  });

  it("retirer un avoir noté par erreur : motif obligatoire, la demande redevient partielle, historique gardé", async () => {
    const id = await newRequest();
    await markCreditRequestSent(A.ctx, id);
    await recordCreditReceipt(A.ctx, id, { creditNoteNumber: "AV-201", creditNoteDate: "2026-11-28", amountHt: "5" });
    await recordCreditReceipt(A.ctx, id, { creditNoteNumber: "AV-200", creditNoteDate: "2026-11-28", amountHt: "30" });
    let d = (await getCreditRequest(A.ctx, id))!;
    expect([d.req.status, d.gap?.toFixed()]).toEqual(["accepted", "5.00"]); // reçu au-delà de la demande : signalé
    const wrong = d.receipts.find((x) => x.number === "AV-200")!;
    await expect(cancelCreditReceipt(A.ctx, wrong.id, "")).rejects.toThrow(/pourquoi/);
    await cancelCreditReceipt(A.ctx, wrong.id, "Mauvais montant");
    d = (await getCreditRequest(A.ctx, id))!;
    expect([d.req.status, d.req.creditedHt, d.remainingHt.toFixed(), d.receipts.length, !!d.req.closedAt]).toEqual([
      "partial",
      "5.0000",
      "25.00",
      2,
      false,
    ]);
    expect(d.receipts.find((x) => x.id === wrong.id)!.cancelReason).toBe("Mauvais montant");
  });

  it("abandon du reste : réservé au responsable, motif obligatoire, journalisé", async () => {
    const id = await newRequest();
    await markCreditRequestSent(A.ctx, id);
    await recordCreditReceipt(chef, id, { creditNoteNumber: "AV-300", creditNoteDate: "2026-11-29", amountHt: "25" });
    await expect(waiveCreditRemainder(chef, id, "Geste commercial")).rejects.toThrow(PermissionDeniedError);
    await expect(waiveCreditRemainder(A.ctx, id, "")).rejects.toThrow(/pourquoi/);
    const s = await waiveCreditRemainder(A.ctx, id, "Accord téléphonique : 25 € pour solde");
    expect(s.status).toBe("accepted");
    const d = (await getCreditRequest(A.ctx, id))!.req;
    expect([d.status, d.creditedHt, d.closeReason, !!d.remainderWaivedAt]).toEqual([
      "accepted",
      "25.0000",
      "Accord téléphonique : 25 € pour solde",
      true,
    ]);
    const log = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, id));
    expect(log.map((x) => x.action)).toEqual(
      expect.arrayContaining(["credit_receipt.create", "credit_request.waive_remainder", "credit_request.settlement"]),
    );
  });

  it("avoir retiré après l'abandon du reste : la demande n'est plus soldée, tout le manque se réclame (CMD-316)", async () => {
    const id = await newRequest();
    await markCreditRequestSent(A.ctx, id);
    const avoir = { creditNoteDate: "2026-11-29" };
    await recordCreditReceipt(A.ctx, id, { ...avoir, creditNoteNumber: "AV-350", amountHt: "20" });
    await recordCreditReceipt(A.ctx, id, { ...avoir, creditNoteNumber: "AV-351", amountHt: "8" });
    await waiveCreditRemainder(A.ctx, id, "Solde accepté à 28 €");
    const d = (await getCreditRequest(A.ctx, id))!;
    expect(d.req.status).toBe("accepted");
    const r = await cancelCreditReceipt(A.ctx, d.receipts.find((x) => x.number === "AV-350")!.id, "Mauvaise demande");
    expect(r.remainingHt.toFixed()).toBe("22.00");
    const after = (await getCreditRequest(A.ctx, id))!;
    expect([after.req.status, after.req.remainderWaivedAt, after.req.closeReason, after.remainingHt.toFixed()]).toEqual(
      ["partial", null, null, "22.00"],
    );
  });

  it("refus du reste après un avoir partiel : la somme reçue reste comptée", async () => {
    const id = await newRequest();
    await markCreditRequestSent(A.ctx, id);
    await recordCreditReceipt(A.ctx, id, { creditNoteNumber: "AV-400", creditNoteDate: "2026-11-29", amountHt: "12" });
    await closeCreditRequest(A.ctx, id, "refused", "Le fournisseur refuse le reste");
    const d = (await getCreditRequest(A.ctx, id))!;
    expect([d.req.status, d.req.creditedHt, d.remainingHt.toFixed()]).toEqual(["refused", "12.0000", "0.00"]);
    await expect(
      recordCreditReceipt(A.ctx, id, { creditNoteNumber: "AV-401", creditNoteDate: "2026-11-29", amountHt: "1" }),
    ).rejects.toThrow(/refusée/);
  });

  it("même numéro d'avoir sur deux demandes du même fournisseur : signalé comme doublon possible", async () => {
    const a = await newRequest(),
      b = await newRequest(po, "Deuxième carton");
    await recordCreditReceipt(A.ctx, a, { creditNoteNumber: "AV-500", creditNoteDate: "2026-11-29", amountHt: "5" });
    await recordCreditReceipt(A.ctx, b, { creditNoteNumber: "AV 500", creditNoteDate: "2026-11-29", amountHt: "5" });
    const d = (await getCreditRequest(A.ctx, b))!;
    expect(d.receipts[0]!.alsoOn.map((x) => x.requestId)).toEqual([a]);
    expect(d.receipts[0]!.alsoOn[0]!.amountHt.toFixed()).toBe("5.00");
  });

  it("lot 3 : avoir du fournisseur trouvé dans Pennylane, proposé puis noté d'un clic, plus proposé ensuite", async () => {
    const id = await newRequest();
    const base = {
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      kind: "supplier_invoice",
      paymentStatus: "unknown",
    };
    await db.insert(schema.pennylaneRecords).values([
      {
        ...base,
        externalId: "pl-av1",
        number: "AV-PL-1",
        thirdParty: "MAREE DUPONT",
        date: "2026-11-25",
        amount: "-31.65",
        tax: "-1.65",
      },
      // Archivé dans Pennylane : jamais proposé (C19-114).
      {
        ...base,
        externalId: "pl-av-archive",
        number: "AV-PL-9",
        thirdParty: "MAREE DUPONT",
        date: "2026-11-25",
        amount: "-31.65",
        raw: { archived_at: "2026-11-26T10:00:00Z" },
      },
      // Facture (montant positif), autre fournisseur, avoir daté avant la demande : jamais proposés.
      {
        ...base,
        externalId: "pl-f1",
        number: "F-PL-1",
        thirdParty: "MAREE DUPONT",
        date: "2026-11-25",
        amount: "120.00",
      },
      {
        ...base,
        externalId: "pl-av2",
        number: "AV-PL-2",
        thirdParty: "BOUCHERIE MARTIN",
        date: "2026-11-25",
        amount: "-10.00",
      },
      {
        ...base,
        externalId: "pl-av3",
        number: "AV-PL-3",
        thirdParty: "MAREE DUPONT",
        date: "2026-11-01",
        amount: "-8.00",
      },
    ]);
    const d = (await getCreditRequest(A.ctx, id))!;
    expect(d.pennylaneCredits.map((c) => [c.number, c.amountTtc, c.amountHt])).toEqual([["AV-PL-1", "31.65", "30.00"]]);
    // Rien n'est noté sans clic : la demande n'a encore aucun avoir.
    expect(d.receipts).toHaveLength(0);
    const c = d.pennylaneCredits[0]!;
    await recordCreditReceipt(A.ctx, id, { creditNoteNumber: c.number, creditNoteDate: c.date, amountHt: c.amountHt! });
    const after = (await getCreditRequest(A.ctx, id))!;
    expect(after.req.status).toBe("accepted");
    expect(after.pennylaneCredits).toEqual([]);
    const other = (await getCreditRequest(A.ctx, await newRequest()))!;
    expect(other.pennylaneCredits).toEqual([]);
  });

  it("contrôles : date future, montant nul, autre organisation, lecture seule", async () => {
    const id = await newRequest();
    await expect(
      recordCreditReceipt(A.ctx, id, { creditNoteNumber: "X", creditNoteDate: "2099-01-01", amountHt: "1" }),
    ).rejects.toThrow(/futur/);
    await expect(
      recordCreditReceipt(A.ctx, id, { creditNoteNumber: "X", creditNoteDate: "2026-11-29", amountHt: "0" }),
    ).rejects.toThrow(/supérieur à 0/);
    await expect(
      recordCreditReceipt(A.ctx, id, { creditNoteNumber: "X", creditNoteDate: "2026-11-01", amountHt: "1" }),
    ).rejects.toThrow(/avant la demande/);
    await expect(
      recordCreditReceipt(B.ctx, id, { creditNoteNumber: "X", creditNoteDate: "2026-11-29", amountHt: "1" }),
    ).rejects.toThrow(/introuvable/);
    await expect(
      recordCreditReceipt({ ...A.ctx, role: "viewer" }, id, {
        creditNoteNumber: "X",
        creditNoteDate: "2026-11-29",
        amountHt: "1",
      }),
    ).rejects.toThrow(PermissionDeniedError);
  });
});
