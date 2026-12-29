import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { listItems } from "@/lib/services/purchasing/stock";
import { cancelOrder, createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder, listOrders, ordersWithNotePhoto } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { AI_PROVIDER, aiMonthSpend } from "@/lib/services/steering/ai-budget";
import { seal } from "@/lib/auth/secret-box";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import {
  MAX_NOTE_PAGES,
  deliveryNoteControl,
  deliveryNotePages,
  readDeliveryNoteFile,
  scanDeliveryNote,
  removeDeliveryNoteScan,
} from "@/lib/services/purchasing/supplier-control";
import { SupplierControlError } from "@/lib/services/purchasing/supplier-control-commun";
import { acknowledgeSupplierGaps, supplierGaps } from "@/lib/services/purchasing/supplier-control-ecarts";
import { pennylaneInvoiceControl } from "@/lib/services/purchasing/supplier-control-factures";
import { orderControlBoard } from "@/lib/services/purchasing/order-control";
import { listAlerts } from "@/lib/services/core/alerts";
import { suggestionsFromOrder } from "@/lib/services/finance/credit-requests-propositions";
import { addDays } from "@/lib/finance";
import { matches } from "@/lib/automations/rules";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement ; lecture du bon et Pennylane simulés (aucun appel réseau).
let A: Awaited<ReturnType<typeof makeTenant>>,
  B: Awaited<ReturnType<typeof makeTenant>>,
  M: Awaited<ReturnType<typeof makeTenant>>,
  V: Awaited<ReturnType<typeof makeTenant>>;
let est: string, po: string;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const KEY = "sk-ant-test-0123456789abcdefghijklmnop";
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const note = (content: unknown) =>
  new Uint8Array([...PNG, ...Buffer.from(`ALTAIR-BL:${JSON.stringify(content)}`, "utf8")]);
const BL = {
  fournisseur: "Primeurs Démo",
  numero: "BL-4521",
  date: TODAY,
  lignes: [
    { libelle: "TOMATES GRAPPE CAT.1", quantite: "10", unite: "kg", prix_unitaire_ht: "2,90", montant_ht: "29,00" },
    { libelle: "Salade batavia", quantite: "10", unite: "pce", prix_unitaire_ht: "0,95", montant_ht: "9,50" },
    { libelle: "Persil plat", quantite: "1", unite: "botte", prix_unitaire_ht: "1,20", montant_ht: "1,20" },
  ],
};
const res = (status: number, body: unknown): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const fake: Fetcher = async (url) => {
  const path = new URL(url).pathname.replace(/^.*\/v2/, "");
  if (path === "/me") return res(200, { company: { id: 1, name: "Primeurs SAS" } });
  if (path === "/supplier_invoices")
    return res(200, {
      has_more: false,
      next_cursor: null,
      items: [
        {
          id: 50,
          invoice_number: "PF-77",
          date: TODAY,
          amount: "40.95",
          payment_status: "to_be_paid",
          supplier: { name: "PRIMEURS DEMO" },
        },
        {
          id: 51,
          invoice_number: "Z-1",
          date: TODAY,
          amount: "10.00",
          payment_status: "to_be_paid",
          supplier: { name: "Boucherie Martin" },
        },
      ],
    });
  if (path === "/supplier_invoices/50/invoice_lines")
    return res(200, {
      has_more: false,
      next_cursor: null,
      items: [
        {
          label: "Tomates grappe",
          quantity: "10",
          unit: "kg",
          raw_currency_unit_price: "2.90",
          currency_amount_before_tax: "29.00",
        },
        {
          label: "Salade batavia",
          quantity: "10",
          unit: "piece",
          raw_currency_unit_price: "0.95",
          currency_amount_before_tax: "9.50",
        },
      ],
    });
  if (path === "/supplier_invoices/51/invoice_lines")
    return res(200, { has_more: false, next_cursor: null, items: [] });
  if (path === "/customer_invoices") return res(200, { has_more: false, next_cursor: null, items: [] });
  return res(403, {});
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fournisseurs");
  B = await makeTenant("Voisin");
  M = await makeTenant("Fournisseurs", "manager");
  V = await makeTenant("Fournisseurs", "viewer");
  for (const x of [M, V]) {
    await db
      .update(schema.memberships)
      .set({ organizationId: A.ctx.organizationId })
      .where(eq(schema.memberships.userId, x.userId));
    x.ctx.organizationId = A.ctx.organizationId;
  }
  const co = await createCompany(A.ctx, { legalName: "Fournisseurs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fournisseurs Paris" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Primeurs Démo" })).id;
  const l = (label: string, unit: "kg" | "pièce", price: string) => ({
    label,
    category: "food" as const,
    quantity: "1",
    unit,
    unitPriceHt: price,
    vatRate: "5,5",
    trackPrice: true,
  });
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "F-0",
    invoiceDate: "2026-11-02",
    lines: [l("Tomates grappe", "kg", "2.80"), l("Salade batavia", "pièce", "0.95"), l("Citrons", "kg", "3.00")],
  });
  const items = await listItems(A.ctx);
  const id = (n: string) => items.find((i) => i.name === n)!.id;
  po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: TODAY })).id;
  await saveOrderDraft(A.ctx, po, {
    expectedDate: TODAY,
    lines: [
      { itemId: id("Tomates grappe"), amount: "10", unitPriceHt: "2.80" },
      { itemId: id("Salade batavia"), amount: "12", unitPriceHt: "0.95" },
      { itemId: id("Citrons"), amount: "2", unitPriceHt: "3.00" },
    ],
  });
  await sendOrder(A.ctx, po);
});
afterAll(async () => {
  await pool.end();
});

describe("Bon de livraison photographié", () => {
  it("sans clé Anthropic : lecture locale gratuite (OCR + règles), même comparaison ; droits et isolation", async () => {
    const fr = TODAY.split("-").reverse().join("/");
    const ocr = new Uint8Array([
      ...PNG,
      ...Buffer.from(
        `ALTAIR-OCR:Primeurs Démo\nSIRET 123 456 789 00012 - 75001 Paris\nBON DE LIVRAISON N° BL-4521\nDate : ${fr}\n` +
          "Réf. Désignation Qté Unité PU HT Montant HT\nTOM1 TOMATES GRAPPE CAT.1 10 kg 2,90 29,00\nSAL2 Salade batavia 10 pce 0,95 9,50\nPER3 Persil plat 1 botte 1,20 1,20\nTotal HT 39,70\nTVA 5,5 % 2,18",
        "utf8",
      ),
    ]);
    const r = await scanDeliveryNote(A.ctx, po, ocr);
    expect(r.status).toBe("lu");
    const c = await deliveryNoteControl(V.ctx, po);
    const by = (n: string) => c.match!.lines.find((l) => (l.expected?.name ?? l.doc?.label) === n)!;
    expect([by("Tomates grappe").gaps, by("Salade batavia").gaps, by("Citrons").gaps, by("Persil plat").gaps]).toEqual([
      ["prix"],
      ["quantite"],
      ["manquant"],
      ["en_plus"],
    ]);
    expect(c.match!.impactHt.toFixed()).toBe("-5.70");
    expect(c.number).toBe("BL-4521");
    const [scan] = await db.select().from(schema.deliveryNoteScans).where(eq(schema.deliveryNoteScans.id, r.scanId));
    expect([scan!.extracted?.engine, scan!.costUsd]).toEqual(["ocr", "0.000000"]);
    // Remise à zéro pour les essais avec la clé facultative.
    await db.delete(schema.deliveryNoteScans).where(eq(schema.deliveryNoteScans.orderId, po));
    await db.delete(schema.notifications).where(eq(schema.notifications.kind, "ecart_fournisseur"));
    await expect(scanDeliveryNote(V.ctx, po, note(BL))).rejects.toThrow(PermissionDeniedError);
    await expect(scanDeliveryNote(B.ctx, po, note(BL))).rejects.toThrow();
    // Clé facultative enregistrée directement (l'écran de saisie a été retiré avec l'assistant, v0.760).
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      provider: AI_PROVIDER,
      status: "connected",
      publicConfig: { monthlyCapUsd: "20" },
      secretEnc: seal(KEY),
    });
    await expect(scanDeliveryNote(A.ctx, po, new Uint8Array([1, 2, 3]))).rejects.toThrow(SupplierControlError);
  });

  it("lu et comparé au détail près : prix, quantité, manquant, produit en plus ; réception préremplie ; notification immédiate", async () => {
    const r = await scanDeliveryNote(A.ctx, po, note(BL));
    expect(r.status).toBe("lu");
    const c = await deliveryNoteControl(V.ctx, po);
    const by = (n: string) => c.match!.lines.find((l) => (l.expected?.name ?? l.doc?.label) === n)!;
    expect(by("Tomates grappe").gaps).toEqual(["prix"]);
    expect(by("Tomates grappe").priceGap!.toString()).toBe("0.1");
    expect(by("Salade batavia").gaps).toEqual(["quantite"]);
    expect(by("Citrons").gaps).toEqual(["manquant"]);
    expect(by("Persil plat").gaps).toEqual(["en_plus"]);
    expect(c.match!.status).toBe("ecart");
    expect(c.match!.impactHt.toFixed()).toBe("-5.70"); // +1,00 tomates −1,90 salade −6,00 citrons +1,20 persil
    const o = (await getOrder(A.ctx, po))!;
    const lineOf = (n: string) => o.lines.find((l) => l.name === n)!.line.id;
    expect(c.prefill).toEqual({
      [lineOf("Tomates grappe")]: { quantity: "10", unitPriceHt: "2.9" },
      [lineOf("Salade batavia")]: { quantity: "10", unitPriceHt: null },
      [lineOf("Citrons")]: { quantity: "0", unitPriceHt: null },
    });
    expect(c.number).toBe("BL-4521");
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, M.userId), eq(schema.notifications.kind, "ecart_fournisseur")));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.title).toBe("Bon de livraison Primeurs Démo : 4 écarts");
    expect(
      await db
        .select()
        .from(schema.notifications)
        .where(and(eq(schema.notifications.userId, V.userId), eq(schema.notifications.kind, "ecart_fournisseur"))),
    ).toHaveLength(0);
    expect((await readDeliveryNoteFile(V.ctx, po, r.scanId))!.mime).toBe("image/png");
    expect(await readDeliveryNoteFile(B.ctx, po, r.scanId).catch(() => null)).toBeNull();
    // Photos montrées dans la commande (Jonas, 25/12) : jamais celles d'une autre société.
    const shown = { id: r.scanId, orderId: po, extracted: null };
    expect(await deliveryNotePages(V.ctx, shown)).toEqual([{ id: r.scanId, pdf: false }]);
    expect(await deliveryNotePages(B.ctx, shown).catch(() => [])).toEqual([]);
    // Onglet « Bons en photo » de l'historique (tour 96).
    const [o1] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, po));
    const est = [o1!.establishmentId];
    expect([...(await ordersWithNotePhoto(V.ctx, est))]).toContain(po);
    expect((await listOrders(V.ctx, est, { status: "bon" })).map((x) => x.order.id)).toContain(po);
    expect((await ordersWithNotePhoto(B.ctx, est)).size).toBe(0);
    expect(Number(await aiMonthSpend(A.ctx.organizationId, new Date(), db))).toBeGreaterThan(0);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "purchase_order.delivery_note_scan"));
    expect(audit.map((a) => (a.after as { engine?: string }).engine).sort()).toEqual(["ia", "ocr"]);
    expect(audit.find((a) => (a.after as { engine?: string }).engine === "ia")!.after).toMatchObject({
      status: "lu",
      lines: 3,
      number: "BL-4521",
    });
  });

  it("bon illisible : conservé en échec avec le motif", async () => {
    const r = await scanDeliveryNote(A.ctx, po, note({ lignes: [] }));
    expect(r).toMatchObject({ status: "echec" });
    expect((await deliveryNoteControl(A.ctx, po)).match).toBeNull();
    await scanDeliveryNote(A.ctx, po, note(BL));
  });

  it("bon de deux pages : la seconde s'ajoute, une page illisible ou déjà lue ne change rien (C03-204)", async () => {
    const page = (p: unknown) => scanDeliveryNote(A.ctx, po, note(p), undefined, undefined, false, true);
    const first = (await deliveryNoteControl(A.ctx, po)).scan!;
    await expect(page({ lignes: [] })).rejects.toThrow("Les pages déjà lues sont gardées");
    await expect(page(BL)).rejects.toThrow("Cette page est déjà lue");
    expect((await deliveryNoteControl(A.ctx, po)).scan!.id).toBe(first.id);
    const r = await page({
      ...BL,
      numero: null,
      lignes: [{ libelle: "Citrons", quantite: "2", unite: "kg", prix_unitaire_ht: "3,00", montant_ht: "6,00" }],
    });
    const c = await deliveryNoteControl(A.ctx, po);
    expect(c.scan!.extracted!.pages).toEqual([first.id]);
    expect(c.number).toBe("BL-4521");
    const by = (n: string) => c.match!.lines.find((l) => l.expected?.name === n)!;
    expect(by("Citrons").gaps).toEqual([]);
    expect(by("Tomates grappe").gaps).toEqual(["prix"]);
    // Page retirée : retour au bon d'une page.
    await removeDeliveryNoteScan(A.ctx, po, r.scanId);
    expect((await deliveryNoteControl(A.ctx, po)).scan!.id).toBe(first.id);
  });

  it("ligne photographiée sur deux pages comptée une fois ; deux téléphones en même temps, aucune page perdue", async () => {
    const page = (...noms: string[]) =>
      scanDeliveryNote(
        A.ctx,
        po,
        note({ ...BL, lignes: noms.map((libelle) => ({ ...BL.lignes[2], libelle })) }),
        undefined,
        undefined,
        false,
        true,
      );
    const labels = async () => (await deliveryNoteControl(A.ctx, po)).scan!.extracted!.lines.map((l) => l.label);
    const start = await labels();
    const a = await page("Persil plat", "Menthe");
    expect(await labels()).toEqual([...start, "Menthe"]);
    const both = await Promise.all([page("Aneth"), page("Cerfeuil")]);
    expect((await labels()).sort()).toEqual([...start, "Menthe", "Aneth", "Cerfeuil"].sort());
    for (const s of [...both, a]) await removeDeliveryNoteScan(A.ctx, po, s.scanId);
    expect(await labels()).toEqual(start);
  });

  it("15 pages au plus pour un même bon (C13-129)", async () => {
    const page = (nom: string) =>
      scanDeliveryNote(
        A.ctx,
        po,
        note({
          ...BL,
          lignes: [{ libelle: nom, quantite: "2", unite: "kg", prix_unitaire_ht: "3,00", montant_ht: "6,00" }],
        }),
        undefined,
        undefined,
        false,
        true,
      );
    const first = (await deliveryNoteControl(A.ctx, po)).scan!;
    await page("Poireaux");
    const S = schema.deliveryNoteScans;
    const deux = (await deliveryNoteControl(A.ctx, po)).scan!;
    await db
      .update(S)
      .set({ extracted: { ...deux.extracted!, pages: Array.from({ length: MAX_NOTE_PAGES - 1 }, () => first.id) } })
      .where(eq(S.id, deux.id));
    await expect(page("Radis")).rejects.toThrow("15 pages au plus");
    await removeDeliveryNoteScan(A.ctx, po, deux.id);
    expect((await deliveryNoteControl(A.ctx, po)).scan!.id).toBe(first.id);
  });

  it("page ajoutée : une seule alerte non lue, celle du bon complet", async () => {
    const unread = async () =>
      (await db.select().from(schema.notifications).where(eq(schema.notifications.kind, "ecart_fournisseur"))).filter(
        (n) => n.userId === M.userId && !n.readAt,
      );
    const first = await scanDeliveryNote(A.ctx, po, note({ ...BL, lignes: BL.lignes.slice(0, 1) }));
    expect((await unread()).map((n) => n.body)).toEqual([expect.stringContaining("2 manquants")]);
    const second = await scanDeliveryNote(
      A.ctx,
      po,
      note({ ...BL, lignes: BL.lignes.slice(1) }),
      undefined,
      undefined,
      false,
      true,
    );
    expect((await unread()).map((n) => n.body)).toEqual([expect.stringContaining("1 manquant,")]);
    for (const s of [second, first]) await removeDeliveryNoteScan(A.ctx, po, s.scanId);
    expect(await unread()).toEqual([]);
  });

  it("page suivante sans première page : refusée", async () => {
    const o = (await getOrder(A.ctx, po))!;
    const other = (
      await createOrder(A.ctx, { establishmentId: est, supplierId: o.order.supplierId, expectedDate: TODAY })
    ).id;
    await saveOrderDraft(A.ctx, other, {
      expectedDate: TODAY,
      lines: [{ itemId: o.lines[0]!.line.itemId, amount: "1", unitPriceHt: "2.80" }],
    });
    await sendOrder(A.ctx, other);
    await expect(scanDeliveryNote(A.ctx, other, note(BL), undefined, undefined, false, true)).rejects.toThrow(
      "première page",
    );
    await cancelOrder(A.ctx, other, "essai");
  });

  it("alerte « écart fournisseur », déclencheur d'automatisation, écarts vus et traités", async () => {
    const gaps = await supplierGaps(A.ctx, [est]);
    expect(gaps.map((g) => [g.source, g.gapCount])).toEqual([["bon_de_livraison", 4]]);
    // Un produit manquant ne vient pas en déduction de ce qui est facturé en trop (C03-172).
    expect(gaps[0]!.impactHt.toFixed()).toBe("-5.70");
    expect(gaps[0]!.overchargedHt.toFixed()).toBe("2.20"); // +1,00 tomates +1,20 persil
    const alerts = (await listAlerts(A.ctx, [est], TODAY)).filter((a) => a.kind === "ecart_fournisseur");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.detail).toMatch(/1 manquant, 1 quantité différente, 1 prix différent, 1 produit non commandé/);
    expect(matches({ trigger: "ecart_fournisseur", minSeverity: "warning" }, alerts[0]!)).toBe(true);
    await expect(acknowledgeSupplierGaps(V.ctx, po)).rejects.toThrow(PermissionDeniedError);
    await acknowledgeSupplierGaps(M.ctx, po);
    expect(await supplierGaps(A.ctx, [est])).toEqual([]);
    // Laissé « traité » exprès : la facture arrive ensuite avec un prix trop haut (C03-203).
  });
});

describe("Facture Pennylane comparée à la commande", () => {
  it("non connecté : état explicite", async () => {
    expect((await pennylaneInvoiceControl(A.ctx, po)).state).toBe("non_connecte");
  });

  it("lignes lues à la synchronisation, facture retrouvée par fournisseur et date, prix comparés au centime", async () => {
    const o = (await getOrder(A.ctx, po))!;
    const id = (n: string) => o.lines.find((l) => l.name === n)!.line.id;
    await receiveOrder(A.ctx, po, {
      receivedDate: TODAY,
      lines: [
        { lineId: id("Tomates grappe"), receivedQuantity: "10", receivedUnitPriceHt: "2.90" },
        { lineId: id("Salade batavia"), receivedQuantity: "10", receivedUnitPriceHt: "0.95" },
        { lineId: id("Citrons"), receivedQuantity: "0", receivedUnitPriceHt: "3.00" },
      ],
    });
    await savePennylaneToken(A.ctx, est, "pl_test_0123456789abcdefWXYZ", db, fake);
    const recs = await db
      .select({ n: schema.pennylaneRecords.number, lines: schema.pennylaneRecords.lines })
      .from(schema.pennylaneRecords)
      .where(eq(schema.pennylaneRecords.establishmentId, est));
    expect(recs.find((r) => r.n === "PF-77")!.lines).toHaveLength(2);
    const c = await pennylaneInvoiceControl(V.ctx, po);
    expect(c).toMatchObject({ state: "compare", how: "fournisseur et date", invoice: { number: "PF-77" } });
    expect(c.match!.lines.map((l) => [l.expected?.name, l.gaps])).toEqual([
      ["Tomates grappe", ["prix"]],
      ["Salade batavia", []],
      ["Citrons", []],
    ]);
    expect(c.match!.impactHt.toFixed()).toBe("1.00");
    // Écarts du bon traités avant l'arrivée de la facture : son prix trop haut est signalé quand même (C03-203).
    expect((await supplierGaps(A.ctx, [est])).map((g) => g.source)).toEqual(["pennylane"]);
    const board = async () => (await orderControlBoard(A.ctx, [est], { from: TODAY, to: TODAY })).rows[0]!.status;
    expect(await board()).toBe("ecart");
    // Commande reçue : le bouton « vus et traités » marche, et rien d'autre ne peut y être modifié (C03-205).
    await acknowledgeSupplierGaps(M.ctx, po);
    expect(await supplierGaps(A.ctx, [est])).toEqual([]);
    expect(await board()).toBe("traite");
    const O = schema.purchaseOrders;
    await expect(db.update(O).set({ comment: "autre" }).where(eq(O.id, po))).rejects.toThrow();
    await expect(db.update(O).set({ supplierGapsAckAt: null, comment: "autre" }).where(eq(O.id, po))).rejects.toThrow();
    await db
      .update(O)
      .set({ supplierGapsAckAt: null, supplierGapsAckBy: null, supplierGapsAckInvoice: null })
      .where(eq(O.id, po));
    const gaps = await supplierGaps(A.ctx, [est]);
    expect(gaps.map((g) => g.source).sort()).toEqual(["bon_de_livraison", "pennylane"]);
    expect(gaps.find((g) => g.source === "pennylane")!.summary).toBe(
      "Facture PF-77 : 1 prix différent · incidence +1,00 € HT",
    );
    // La facture fait foi : le surcoût n'est pas compté une deuxième fois par le bon de livraison (C03-173).
    expect(gaps.map((g) => [g.source, g.overchargedHt.toFixed()]).sort()).toEqual([
      ["bon_de_livraison", "0.00"],
      ["pennylane", "1.00"],
    ]);
  });

  it("demande d'avoir préremplie : écart de prix repris de la facture Pennylane, jamais en double", async () => {
    const withReception = (await suggestionsFromOrder(A.ctx, po))!;
    expect(
      withReception.suggestions
        .filter((x) => x.reason === "erreur_prix")
        .map((x) => [x.label, x.expectedUnitPriceHt, x.deliveredUnitPriceHt, x.note]),
    ).toEqual([["Tomates grappe", "2.8", "2.9", ""]]);
    expect(withReception.pennylane).toEqual({ number: "PF-77", added: 0 });
    // Prix saisi à la réception = prix commandé : seule la facture Pennylane révèle l'écart.
    const o = (await getOrder(A.ctx, po))!;
    const tomates = o.lines.find((l) => l.name === "Tomates grappe")!.line.itemId;
    const po2 = (
      await createOrder(A.ctx, { establishmentId: est, supplierId: o.order.supplierId, expectedDate: TODAY })
    ).id;
    await saveOrderDraft(A.ctx, po2, {
      expectedDate: TODAY,
      lines: [{ itemId: tomates, amount: "10", unitPriceHt: "2.80" }],
    });
    await sendOrder(A.ctx, po2);
    const l2 = (await getOrder(A.ctx, po2))!.lines[0]!.line.id;
    await receiveOrder(A.ctx, po2, {
      receivedDate: TODAY,
      lines: [{ lineId: l2, receivedQuantity: "10", receivedUnitPriceHt: "2.80" }],
    });
    // La facture est déjà celle de la première livraison du jour : jamais réclamée une deuxième fois (C12-345).
    expect((await pennylaneInvoiceControl(A.ctx, po)).invoice?.number).toBe("PF-77");
    expect((await pennylaneInvoiceControl(A.ctx, po2)).state).toBe("aucune_facture");
    expect((await suggestionsFromOrder(A.ctx, po2))!.pennylane).toBeNull();
    // Deuxième facture du même fournisseur, du jour, avec les seules tomates ; la première est de la veille.
    const R = schema.pennylaneRecords;
    const [pf77] = await db.select().from(R).where(eq(R.number, "PF-77"));
    await db
      .update(R)
      .set({ date: addDays(TODAY, -1) })
      .where(eq(R.id, pf77!.id));
    const lines = (pf77!.lines as { label: string }[]).filter((l) => /tomate/i.test(l.label));
    expect(lines).toHaveLength(1);
    await db
      .insert(R)
      .values({ ...pf77!, id: crypto.randomUUID(), externalId: "pf-78", number: "PF-78", lines: lines as never });
    const r = (await suggestionsFromOrder(A.ctx, po2))!;
    expect(
      r.suggestions.filter((x) => x.reason === "erreur_prix").map((x) => [x.label, x.quantity, x.unitPriceHt, x.note]),
    ).toEqual([["Tomates grappe", "10", "0.1", "Facture Pennylane PF-78 : 2,9 € au lieu de 2,8 € commandé"]]);
    expect(r.pennylane).toEqual({ number: "PF-78", added: 1 });
  });
});
