import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelInvoice, createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { createProduct } from "@/lib/services/purchasing/products";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { closeCreditRequest, createCreditRequest, markCreditRequestSent } from "@/lib/services/finance/credit-requests";
import {
  creditRequestEmailText,
  creditRequestsFor,
  getCreditRequest,
  listCreditRequests,
  pendingTotal,
} from "@/lib/services/finance/credit-requests-lecture";
import { suggestionsFromInvoice, suggestionsFromOrder } from "@/lib/services/finance/credit-requests-propositions";
import { recordCreditReceipt } from "@/lib/services/finance/credit-receipts";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, other: string, lait: string, oeufs: string, po: string;
const level = async (itemId: string) =>
  (await stockLevels(A.ctx, est, { asOf: "2026-11-30" })).find((r) => r.item.id === itemId)!.quantity!.toString();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Avoir");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Avoir SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Avoir Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie Martin", email: "avoirs@exemple.fr" })).id;
  other = (await createSupplier(A.ctx, { name: "Épicerie Fine" })).id;
  lait = (
    await createProduct(A.ctx, {
      name: "Lait entier",
      unit: "L",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "1,10",
      supplierRef: "LT-1",
    })
  ).id;
  oeufs = (
    await createProduct(A.ctx, {
      name: "Œufs",
      unit: "pièce",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "0,25",
    })
  ).id;
  await db
    .update(schema.purchaseItems)
    .set({ catalogPriceDate: "2026-10-01" })
    .where(eq(schema.purchaseItems.organizationId, A.ctx.organizationId));
  const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-01" })).id;
  await saveInventoryCounts(A.ctx, inv, [
    { itemId: lait, quantity: "4" },
    { itemId: oeufs, quantity: "30" },
  ]);
  await validateInventory(A.ctx, inv);
  po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-20" })).id;
  await saveOrderDraft(A.ctx, po, {
    expectedDate: "2026-11-20",
    lines: [
      { itemId: lait, amount: "24", unitPriceHt: "1.10" },
      { itemId: oeufs, amount: "90", unitPriceHt: "0.25" },
    ],
  });
  await sendOrder(A.ctx, po);
  const o = (await getOrder(A.ctx, po))!;
  await receiveOrder(A.ctx, po, {
    receivedDate: "2026-11-21",
    deliveryNoteNumber: "BL-9",
    lines: [
      { lineId: o.lines[0]!.line.id, receivedQuantity: "18", receivedUnitPriceHt: "1.15" },
      { lineId: o.lines[1]!.line.id, receivedQuantity: "90", receivedUnitPriceHt: "0.25" },
    ],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Demande d'avoir depuis une réception", () => {
  let id: string;
  it("propose les écarts : manquant au prix commandé, hausse de prix sur la quantité livrée", async () => {
    const s = (await suggestionsFromOrder(A.ctx, po))!;
    expect(s.suggestions.map((x) => [x.label, x.reason, x.quantity, x.unitPriceHt])).toEqual([
      ["Lait entier", "manquant", "6", "1.1"],
      ["Lait entier", "erreur_prix", "18", "0.05"],
    ]);
    expect(s.received.map((x) => x.label)).toEqual(["Lait entier", "Œufs"]);
  });

  it("crée la demande numérotée, montants au centime, liée à la commande ; contrôles", async () => {
    const r = await createCreditRequest(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      requestDate: "2026-11-22",
      purchaseOrderId: po,
      comment: "Merci",
      lines: [
        { itemId: lait, label: "Lait entier", unit: "L", reason: "manquant", quantity: "6", unitPriceHt: "1,10" },
        { itemId: lait, label: "Lait entier", unit: "L", reason: "erreur_prix", quantity: "18", unitPriceHt: "0.05" },
      ],
    });
    id = r.id;
    expect([r.number, r.totalHt, r.status]).toEqual(["DA-2026-0001", "7.5000", "open"]); // 6,60 + 0,90
    expect((await creditRequestsFor(A.ctx, { orderId: po })).map((x) => x.number)).toEqual(["DA-2026-0001"]);
    await expect(
      createCreditRequest(A.ctx, {
        establishmentId: est,
        supplierId: other,
        requestDate: "2026-11-22",
        purchaseOrderId: po,
        lines: [{ label: "X", unit: "kg", reason: "autre", quantity: "1", unitPriceHt: "1" }],
      }),
    ).rejects.toThrow(/même fournisseur/);
    await expect(
      createCreditRequest(A.ctx, {
        establishmentId: est,
        supplierId: sup,
        requestDate: "2099-01-01",
        lines: [{ label: "X", unit: "kg", reason: "autre", quantity: "1", unitPriceHt: "1" }],
      }),
    ).rejects.toThrow(/futur/);
    await expect(
      createCreditRequest(A.ctx, {
        establishmentId: est,
        supplierId: sup,
        requestDate: "2026-11-22",
        lines: [{ label: "X", unit: "kg", reason: "autre", quantity: "0", unitPriceHt: "1" }],
      }),
    ).rejects.toThrow(/supérieur à 0/);
    // Aucune incidence sur le stock.
    expect(await level(lait)).toBe("22");
  });

  it("e-mail prérempli, envoi, avoir saisi : demande soldée, stock inchangé ; annulation de l'avoir = demande rouverte", async () => {
    const full = (await getCreditRequest(A.ctx, id))!;
    const mail = creditRequestEmailText(full, "Le Bistrot");
    expect(mail.subject).toContain("DA-2026-0001");
    expect(mail.body).toContain("Lait entier (réf. LT-1) : produit manquant, 6 L × 1,10 € = 6,60 € HT");
    expect(mail.body).toContain("BL BL-9");
    await markCreditRequestSent(A.ctx, id);
    await expect(markCreditRequestSent(A.ctx, id)).rejects.toThrow(/envoyée/);
    await expect(
      createInvoice(A.ctx, {
        establishmentId: est,
        supplierId: sup,
        kind: "invoice",
        invoiceNumber: "X",
        invoiceDate: "2026-11-25",
        creditRequestId: id,
        lines: [
          {
            label: "Lait entier",
            category: "food",
            quantity: "6",
            unit: "L",
            unitPriceHt: "1.10",
            vatRate: "5,5",
            trackPrice: true,
          },
        ],
      }),
    ).rejects.toThrow(/Seul un avoir/);
    const cn = await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      kind: "credit_note",
      invoiceNumber: "AV-1",
      invoiceDate: "2026-11-25",
      creditRequestId: id,
      lines: [
        {
          label: "Lait entier",
          category: "food",
          quantity: "6",
          unit: "L",
          unitPriceHt: "1.10",
          vatRate: "5,5",
          trackPrice: true,
        },
      ],
    });
    // Audit Achats du 20/12/2026 (AV-01) : 6,60 € reçus sur 7,50 € demandés = avoir partiel, la demande reste ouverte.
    const after = (await getCreditRequest(A.ctx, id))!;
    expect([after.req.status, after.req.creditedHt, after.remainingHt.toFixed(), after.creditNote?.number]).toEqual([
      "partial",
      "6.6000",
      "0.90",
      "AV-1",
    ]);
    expect(pendingTotal(await listCreditRequests(A.ctx, [est], { status: "ouvertes" })).toFixed()).toBe("0.90");
    expect(await level(lait)).toBe("22"); // l'avoir d'une livraison réceptionnée ne recompte pas le stock
    // Avoir complémentaire : la demande est soldée seulement maintenant.
    const cn2 = await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      kind: "credit_note",
      invoiceNumber: "AV-2",
      invoiceDate: "2026-11-26",
      creditRequestId: id,
      lines: [
        {
          label: "Lait entier",
          category: "food",
          quantity: "18",
          unit: "L",
          unitPriceHt: "0.05",
          vatRate: "5,5",
          trackPrice: false,
        },
      ],
    });
    const done = (await getCreditRequest(A.ctx, id))!;
    expect([done.req.status, done.req.creditedHt, done.remainingHt.toFixed(), done.receipts.length]).toEqual([
      "accepted",
      "7.5000",
      "0.00",
      2,
    ]);
    // Annuler un des deux avoirs rouvre la demande en partiel, jamais en « reçu ».
    await cancelInvoice(A.ctx, { id: cn.id, reason: "Erreur de saisie" });
    expect((await getCreditRequest(A.ctx, id))!.req.status).toBe("partial");
    await cancelInvoice(A.ctx, { id: cn2.id, reason: "Erreur de saisie" });
    expect((await getCreditRequest(A.ctx, id))!.req.status).toBe("sent");
    expect(pendingTotal(await listCreditRequests(A.ctx, [est], { status: "ouvertes" })).toFixed()).toBe("7.50");
  });

  it("refus : figée en base, lignes jamais modifiables", async () => {
    await closeCreditRequest(A.ctx, id, "refused", "Hors délai");
    await expect(closeCreditRequest(A.ctx, id, "cancelled", "Encore")).rejects.toThrow(/refusée/);
    await expect(
      db.update(schema.creditRequests).set({ status: "sent" }).where(eq(schema.creditRequests.id, id)),
    ).rejects.toThrow();
    await expect(
      db.update(schema.creditRequestLines).set({ note: "x" }).where(eq(schema.creditRequestLines.requestId, id)),
    ).rejects.toThrow();
    await expect(db.delete(schema.creditRequests).where(eq(schema.creditRequests.id, id))).rejects.toThrow();
  });
});

describe("Retrait du stock (retour fournisseur)", () => {
  it("retire la marchandise abîmée du stock, la remet si la demande est annulée", async () => {
    expect(await level(oeufs)).toBe("120");
    await expect(
      createCreditRequest(A.ctx, {
        establishmentId: est,
        supplierId: sup,
        requestDate: "2026-11-22",
        removeFromStock: true,
        lines: [{ itemId: lait, label: "Lait entier", unit: "L", reason: "manquant", quantity: "1", unitPriceHt: "1" }],
      }),
    ).rejects.toThrow(/Aucune ligne/);
    const r = await createCreditRequest(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      requestDate: "2026-11-22",
      purchaseOrderId: po,
      removeFromStock: true,
      lines: [
        {
          itemId: oeufs,
          label: "Œufs",
          unit: "pièce",
          reason: "abime",
          quantity: "12",
          unitPriceHt: "0.25",
          note: "Plateau écrasé",
        },
      ],
    });
    expect(r.number).toBe("DA-2026-0002");
    expect(await level(oeufs)).toBe("108");
    const d = (await getCreditRequest(A.ctx, r.id))!;
    expect(d.removed).toHaveLength(1);
    const [loss] = await db.select().from(schema.stockLosses).where(eq(schema.stockLosses.creditRequestId, r.id));
    expect([loss!.reason, loss!.value, loss!.comment]).toEqual([
      "retour_fournisseur",
      "3.0000",
      "Demande d'avoir DA-2026-0002",
    ]);
    await closeCreditRequest(A.ctx, r.id, "cancelled", "Fournisseur repasse demain");
    expect(await level(oeufs)).toBe("120");
  });

  it("mois clôturé : ni retrait du stock, ni retour en stock ; la demande seule reste possible (C19-146)", async () => {
    const input = (removeFromStock: boolean) => ({
      establishmentId: est,
      supplierId: other,
      requestDate: "2026-11-22",
      removeFromStock,
      lines: [
        { itemId: oeufs, label: "Œufs", unit: "pièce", reason: "abime" as const, quantity: "10", unitPriceHt: "0.25" },
      ],
    });
    const before = await createCreditRequest(A.ctx, input(true));
    const P = schema.periodCloses;
    const [lock] = await db
      .insert(P)
      .values({ organizationId: A.ctx.organizationId, establishmentId: est, month: "2026-11", snapshot: {} })
      .returning();
    try {
      await expect(createCreditRequest(A.ctx, input(true))).rejects.toThrow(/clôturé.*sans retirer les produits/);
      await expect(closeCreditRequest(A.ctx, before.id, "cancelled", "Erreur de saisie")).rejects.toThrow(/clôturé/);
      expect((await getCreditRequest(A.ctx, before.id))!.req.status).toBe("open");
      expect(await level(oeufs)).toBe("110");
      const alone = await createCreditRequest(A.ctx, input(false));
      await closeCreditRequest(A.ctx, alone.id, "cancelled", "Erreur de saisie");
    } finally {
      await db.delete(P).where(eq(P.id, lock!.id));
    }
    await closeCreditRequest(A.ctx, before.id, "cancelled", "Erreur de saisie");
    expect(await level(oeufs)).toBe("120");
  });

  it("depuis une facture : lignes proposées, commande héritée de la facture", async () => {
    const inv = await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: other,
      invoiceNumber: "EF-1",
      invoiceDate: "2026-11-23",
      lines: [
        {
          label: "Sel fin",
          category: "food",
          quantity: "5",
          unit: "kg",
          unitPriceHt: "0.80",
          vatRate: "5,5",
          trackPrice: true,
        },
      ],
    });
    const s = (await suggestionsFromInvoice(A.ctx, inv.id))!;
    expect(s.received.map((x) => [x.label, x.quantity, x.unitPriceHt])).toEqual([["Sel fin", "5", "0.8"]]);
    const r = await createCreditRequest(A.ctx, {
      establishmentId: est,
      supplierId: other,
      requestDate: "2026-11-23",
      invoiceId: inv.id,
      lines: [
        {
          itemId: s.received[0]!.itemId,
          label: "Sel fin",
          unit: "kg",
          reason: "erreur_quantite",
          quantity: "1",
          unitPriceHt: "0.80",
        },
      ],
    });
    expect([r.invoiceId, r.purchaseOrderId]).toEqual([inv.id, null]);
    expect((await creditRequestsFor(A.ctx, { invoiceId: inv.id })).length).toBe(1);
  });
});

describe("Isolation et permissions", () => {
  it("autre organisation, lecture seule, périmètre", async () => {
    const [any] = await listCreditRequests(A.ctx, [est]);
    expect(await getCreditRequest(B.ctx, any!.req.id)).toBeNull();
    expect(await suggestionsFromOrder(B.ctx, po)).toBeNull();
    await expect(
      createCreditRequest(B.ctx, {
        establishmentId: est,
        supplierId: sup,
        requestDate: "2026-11-22",
        lines: [{ label: "X", unit: "kg", reason: "autre", quantity: "1", unitPriceHt: "1" }],
      }),
    ).rejects.toThrow();
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    expect(await getCreditRequest(viewer, any!.req.id)).not.toBeNull();
    await expect(
      createCreditRequest(viewer, {
        establishmentId: est,
        supplierId: sup,
        requestDate: "2026-11-22",
        lines: [{ label: "X", unit: "kg", reason: "autre", quantity: "1", unitPriceHt: "1" }],
      }),
    ).rejects.toThrow(PermissionDeniedError);
    const restricted: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [] };
    await expect(getCreditRequest(restricted, any!.req.id)).rejects.toThrow();
  });
});

/** Attend que n requêtes soient bloquées sur un verrou (l'autre « onglet » tient la ligne). */
async function waitForLockWaiters(n: number) {
  for (let i = 0; i < 200; i++) {
    const r = await pool.query<{ n: number }>(
      "select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
    );
    if (r.rows[0]!.n >= n) return;
    await new Promise((ok) => setTimeout(ok, 25));
  }
  throw new Error("Aucune requête en attente de verrou.");
}

describe("Demande d'avoir : actions concurrentes", () => {
  const newRequest = async () =>
    (
      await createCreditRequest(A.ctx, {
        establishmentId: est,
        supplierId: sup,
        requestDate: "2026-11-22",
        purchaseOrderId: po,
        lines: [
          { itemId: lait, label: "Lait entier", unit: "L", reason: "manquant", quantity: "1", unitPriceHt: "1.10" },
        ],
      })
    ).id;
  /** Un autre onglet solde la demande ; sa transaction reste ouverte jusqu'à commit. */
  const acceptElsewhere = async (other: import("pg").PoolClient, id: string) => {
    await other.query("begin");
    await other.query(
      "update credit_requests set status = 'accepted', credited_ht = '1.10', closed_at = now() where id = $1",
      [id],
    );
  };

  it("annulation ou envoi pendant qu'un avoir solde la demande : refusés, la demande reste soldée", async () => {
    const id = await newRequest();
    const other = await pool.connect();
    try {
      await acceptElsewhere(other, id);
      const cancel = closeCreditRequest(A.ctx, id, "cancelled", "Plus besoin");
      const send = markCreditRequestSent(A.ctx, id);
      cancel.catch(() => {});
      send.catch(() => {});
      await waitForLockWaiters(2);
      await other.query("commit");
      await expect(cancel).rejects.toThrow(/vient d'être modifiée/);
      await expect(send).rejects.toThrow(/vient d'être modifiée/);
    } finally {
      other.release();
    }
    const r = (await getCreditRequest(A.ctx, id))!.req;
    expect([r.status, r.creditedHt, r.sentAt]).toEqual(["accepted", "1.1000", null]);
  });

  it("avoir saisi pendant que la demande est soldée ailleurs : refusé, aucun avoir enregistré", async () => {
    const id = await newRequest();
    const other = await pool.connect();
    try {
      await acceptElsewhere(other, id);
      const cn = createInvoice(A.ctx, {
        establishmentId: est,
        supplierId: sup,
        kind: "credit_note",
        invoiceNumber: "AV-RACE",
        invoiceDate: "2026-11-25",
        creditRequestId: id,
        lines: [
          {
            label: "Lait entier",
            category: "food",
            quantity: "1",
            unit: "L",
            unitPriceHt: "2",
            vatRate: "5,5",
            trackPrice: false,
          },
        ],
      });
      cn.catch(() => {});
      await waitForLockWaiters(1);
      await other.query("commit");
      await expect(cn).rejects.toThrow(/vient d'être soldée ou annulée/);
    } finally {
      other.release();
    }
    const d = (await getCreditRequest(A.ctx, id))!;
    expect([d.req.status, d.req.creditedHt, d.creditNote]).toEqual(["accepted", "1.1000", null]);
  });
});

describe("Délai d'attente", () => {
  it("compte en jours calendaires de Paris, même pour un envoi entre minuit et 1 h (2 h l'été)", async () => {
    const paris = (d: Date) =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Paris",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(d);
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
    const shift = (iso: string, days: number) =>
      new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
    /** Instant correspondant à 00:30, heure de Paris, du jour donné. */
    const halfPastMidnight = (iso: string) =>
      ["+01:00", "+02:00"].map((o) => new Date(`${iso}T00:30:00${o}`)).find((d) => paris(d) === `${iso}, 00:30`)!;
    const ids = [
      await createCreditRequest(A.ctx, {
        establishmentId: est,
        supplierId: sup,
        requestDate: shift(day, -7),
        lines: [{ label: "X", unit: "kg", reason: "autre", quantity: "1", unitPriceHt: "1" }],
      }),
      await createCreditRequest(A.ctx, {
        establishmentId: est,
        supplierId: sup,
        requestDate: shift(day, -7),
        lines: [{ label: "Y", unit: "kg", reason: "autre", quantity: "1", unitPriceHt: "1" }],
      }),
    ].map((r) => r.id);
    await db
      .update(schema.creditRequests)
      .set({ status: "sent", sentAt: halfPastMidnight(day) })
      .where(eq(schema.creditRequests.id, ids[0]!));
    await db
      .update(schema.creditRequests)
      .set({ status: "sent", sentAt: halfPastMidnight(shift(day, -7)) })
      .where(eq(schema.creditRequests.id, ids[1]!));
    const rows = await listCreditRequests(A.ctx, [est]);
    expect(ids.map((id) => rows.find((r) => r.req.id === id)!.waitingDays)).toEqual([0, 7]);
    // Avoir partiel noté aujourd'hui : le fournisseur a répondu, le reste s'attend depuis aujourd'hui (CMD-362).
    await recordCreditReceipt(A.ctx, ids[1]!, {
      creditNoteNumber: "AV-PART-362",
      creditNoteDate: day,
      amountHt: "0.4",
    });
    const after = (await listCreditRequests(A.ctx, [est])).find((r) => r.req.id === ids[1])!;
    expect([after.req.status, after.waitingDays]).toEqual(["partial", 0]);
  });

  it("demande annulée après un inventaire : dit que le stock ne change pas (CMD-317)", async () => {
    const cree = async () =>
      (
        await createCreditRequest(A.ctx, {
          establishmentId: est,
          supplierId: other,
          requestDate: "2026-11-25",
          removeFromStock: true,
          lines: [
            { itemId: oeufs, label: "Œufs", unit: "pièce", reason: "abime", quantity: "10", unitPriceHt: "0.25" },
          ],
        })
      ).id;
    const avant = await cree();
    expect(await closeCreditRequest(A.ctx, avant, "cancelled", "Erreur de saisie")).toEqual({ countedOn: null });
    const id = await cree();
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-27" })).id;
    await saveInventoryCounts(A.ctx, inv, [{ itemId: oeufs, quantity: "50" }]);
    await validateInventory(A.ctx, inv);
    expect(await closeCreditRequest(A.ctx, id, "cancelled", "Erreur de saisie")).toEqual({ countedOn: "2026-11-27" });
    expect(await level(oeufs)).toBe("50");
  });
});
