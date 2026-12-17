import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice, createSupplier } from "@/lib/services/purchasing/purchases";
import { createProduct, recordLoss, saveStockSettings } from "@/lib/services/purchasing/products";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { createOrder, getOrder, receiveOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { saveEquipment } from "@/lib/services/haccp/haccp";
import { getIssue, reportIssue, saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import {
  AutomationError,
  createRule,
  previewRule,
  runAutomations,
  setPaused,
  updateRule,
} from "@/lib/services/steering/automations";
import {
  countPendingDrafts,
  discardDraft,
  expireStaleDrafts,
  getDraft,
  listDrafts,
  prepareDrafts,
  validateDraft,
  type CreditPayload,
  type PurchaseOrderPayload,
} from "@/lib/services/steering/automation-drafts";
import { PermissionDeniedError, ROLE_PERMISSIONS, type AccessContext, type Role } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
const TODAY = "2026-11-28";
const NOW = new Date("2026-11-28T10:00:00+01:00");
const TOMORROW = "2026-11-29",
  NOW2 = new Date("2026-11-29T10:00:00+01:00");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let estA: string,
  estB: string,
  sup: string,
  sup2: string,
  beurre: string,
  lait: string,
  sel: string,
  farine: string,
  creme: string,
  oeufs: string;
let chefId: string, staffId: string;
const org = () => A.ctx.organizationId;
const drafts = (where: Partial<{ ruleId: string; kind: string; status: string }> = {}) =>
  db
    .select()
    .from(schema.automationDrafts)
    .where(
      and(
        eq(schema.automationDrafts.organizationId, org()),
        where.ruleId ? eq(schema.automationDrafts.ruleId, where.ruleId) : undefined,
        where.kind ? eq(schema.automationDrafts.kind, where.kind) : undefined,
        where.status ? eq(schema.automationDrafts.status, where.status) : undefined,
      ),
    );
const bell = (userId: string) =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.kind, "automatisation")));
const audits = (action: string) =>
  db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.organizationId, org()), eq(schema.auditLog.action, action)));
const as = (role: Role, establishmentIds: string[] | null = null): AccessContext => ({
  ...A.ctx,
  role,
  establishmentIds,
});
async function member(name: string, role: Role, ests: string[] | null = null) {
  const userId = await createUser({ email: `${name}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  const [m] = await db
    .insert(schema.memberships)
    .values({ userId, organizationId: org(), role, allEstablishments: ests === null })
    .returning();
  if (ests)
    await db
      .insert(schema.membershipEstablishments)
      .values(ests.map((establishmentId) => ({ membershipId: m!.id, establishmentId })));
  return userId;
}
const line = (label: string, unit: "kg" | "L" | "pièce", quantity: string, price: string) => ({
  label,
  category: "food" as const,
  quantity,
  unit,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Brouillons");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Brouillons SAS" });
  estA = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot A" })).id;
  estB = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot B" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie Martin" })).id;
  sup2 = (await createSupplier(A.ctx, { name: "Laiterie Durand" })).id;
  beurre = (await createProduct(A.ctx, { name: "Beurre", unit: "kg", category: "food" })).id;
  lait = (await createProduct(A.ctx, { name: "Lait", unit: "L", category: "food", packLabel: "Pack", packSize: "6" }))
    .id;
  sel = (await createProduct(A.ctx, { name: "Sel", unit: "kg", category: "food" })).id;
  farine = (await createProduct(A.ctx, { name: "Farine", unit: "kg", category: "food" })).id;
  creme = (await createProduct(A.ctx, { name: "Crème", unit: "L", category: "food" })).id;
  oeufs = (await createProduct(A.ctx, { name: "Œufs", unit: "pièce", category: "food" })).id;
  // Prix connus (facture du 15/11 chez la Crèmerie), puis inventaire du 20/11 dans chaque établissement.
  for (const est of [estA, estB]) {
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: `F-${est.slice(0, 4)}`,
      invoiceDate: "2026-11-15",
      lines: [
        line("Beurre", "kg", "1", "9.00"),
        line("Lait", "L", "6", "1.10"),
        line("Farine", "kg", "1", "1.00"),
        line("Crème", "L", "1", "4.00"),
      ],
    });
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-20" })).id;
    await saveInventoryCounts(A.ctx, inv, [
      { itemId: beurre, quantity: "2" },
      { itemId: lait, quantity: "6" },
      { itemId: farine, quantity: "1" },
      { itemId: creme, quantity: "10" },
    ]);
    await validateInventory(A.ctx, inv);
  }
  await saveStockSettings(A.ctx, estA, [
    { itemId: beurre, minStock: "5", targetStock: "12" },
    { itemId: lait, minStock: "12", targetStock: "24" },
    { itemId: sel, minStock: "2" },
    { itemId: farine, minStock: "5", targetStock: "10" },
    { itemId: creme, minStock: "5" },
  ]);
  // Farine déjà commandée (envoyée) : pas de brouillon.
  const po = (await createOrder(A.ctx, { establishmentId: estA, supplierId: sup, expectedDate: "2026-11-30" })).id;
  await saveOrderDraft(A.ctx, po, {
    expectedDate: "2026-11-30",
    lines: [{ itemId: farine, amount: "10", unitPriceHt: "1" }],
  });
  await sendOrder(A.ctx, po);
  chefId = await member("chef-brouillons", "chef");
  staffId = await member("serveur-brouillons", "staff");
});
afterAll(async () => {
  await pool.end();
});

describe("règles qui préparent : création", () => {
  it("action incompatible, droit d'achat manquant, seuil obligatoire", async () => {
    await expect(
      createRule(A.ctx, {
        name: "Mauvaise",
        trigger: "haccp",
        action: "draft_purchase_order",
        recipientIds: [A.ctx.userId],
      }),
    ).rejects.toThrow(/pas possible pour cette situation/);
    await expect(
      createRule(A.ctx, { name: "Écart", trigger: "ecart_stock", recipientIds: [A.ctx.userId] }),
    ).rejects.toThrow(/montant/);
    await expect(
      createRule(as("manager"), {
        name: "Réassort",
        trigger: "stock",
        action: "draft_purchase_order",
        recipientIds: [A.ctx.userId],
      }),
    ).rejects.toThrow(PermissionDeniedError);
    // Rôle de direction privé du droit d'achat (aucun rôle réel aujourd'hui) : la règle « préparer un bon de commande » est refusée.
    const saved = ROLE_PERMISSIONS.director;
    (ROLE_PERMISSIONS as Record<Role, readonly string[]>).director = saved.filter((p) => p !== "purchases.manage");
    try {
      await expect(
        createRule(as("director"), {
          name: "Réassort",
          trigger: "stock",
          action: "draft_purchase_order",
          recipientIds: [A.ctx.userId],
        }),
      ).rejects.toThrow(PermissionDeniedError);
      await expect(
        createRule(as("director"), { name: "Prévenir", trigger: "stock", recipientIds: [A.ctx.userId] }),
      ).resolves.toMatchObject({ action: "notify" });
    } finally {
      (ROLE_PERMISSIONS as Record<Role, readonly string[]>).director = saved;
    }
    await db.delete(schema.automationRules).where(eq(schema.automationRules.organizationId, org()));
  });
});

describe("bon de commande", () => {
  let rule: string, supDraft: string, selDraft: string;

  it("produits sous le minimum : un brouillon par fournisseur, prix connu ou « Donnée manquante », rien de créé dans les commandes", async () => {
    rule = (
      await createRule(A.ctx, {
        name: "Réassort A",
        trigger: "stock",
        action: "draft_purchase_order",
        establishmentId: estA,
        recipientIds: [A.ctx.userId, chefId, staffId],
      })
    ).id;
    const preview = await previewRule(A.ctx, rule, TODAY, undefined, NOW);
    expect(preview[0]!.items.map((i) => i.title).sort()).toEqual([
      "Bon de commande : Crèmerie Martin (2 produits)",
      "Bon de commande : fournisseur à choisir (1 produit)",
    ]);
    expect(await drafts()).toHaveLength(0); // l'aperçu n'écrit rien
    const ordersBefore = await db
      .select()
      .from(schema.purchaseOrders)
      .where(eq(schema.purchaseOrders.organizationId, org()));
    const r = await runAutomations(org(), TODAY, 10, db, NOW);
    expect(r.drafts).toBe(2);
    expect(
      await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.organizationId, org())),
    ).toHaveLength(ordersBefore.length);
    const list = await drafts({ ruleId: rule });
    const s = list.find((d) => (d.payload as unknown as PurchaseOrderPayload).supplierId === sup)!;
    const n = list.find((d) => (d.payload as unknown as PurchaseOrderPayload).supplierId === null)!;
    supDraft = s.id;
    selDraft = n.id;
    const sp = s.payload as unknown as PurchaseOrderPayload;
    expect(sp.lines.map((l) => [l.name, l.amount, l.unitPriceHt, l.priceSource])).toEqual([
      ["Beurre", "10.0000", "9.000000", "facture"],
      ["Lait", "3.0000", "1.100000", "facture"],
    ]); // 18 L → 3 packs de 6
    expect(sp.lines.some((l) => l.itemId === farine)).toBe(false); // déjà commandée (envoyée)
    expect(sp.lines.some((l) => l.itemId === creme)).toBe(false); // au-dessus du minimum
    const np = n.payload as unknown as PurchaseOrderPayload;
    expect(np.lines.map((l) => [l.name, l.amount, l.unitPriceHt])).toEqual([["Sel", "2.0000", null]]); // prix « Donnée manquante », jamais 0
    expect(n.summary).toContain("Donnée manquante");
    expect([s.status, s.preparedFor, s.establishmentId]).toEqual(["pending", A.ctx.userId, estA]);
    // Cloche : propriétaire et chef (droit d'achat) ; le serveur, sans droit, n'est pas prévenu.
    expect((await bell(A.ctx.userId)).filter((x) => x.href?.startsWith("/automatisations/brouillons/"))).toHaveLength(
      2,
    );
    expect(await bell(chefId)).toHaveLength(2);
    expect(await bell(staffId)).toHaveLength(0);
    const a = await audits("automation.draft_prepare");
    expect(a).toHaveLength(2);
    expect(a[0]!.after).toMatchObject({ ruleId: rule, kind: "purchase_order", automated: true });
  });

  it("idempotent : une deuxième passe et le lendemain ne recréent rien", async () => {
    expect((await runAutomations(org(), TODAY, 11, db, NOW)).drafts).toBe(0);
    expect((await runAutomations(org(), TOMORROW, 9, db, NOW2)).drafts).toBe(0);
    expect(await drafts({ ruleId: rule })).toHaveLength(2);
  });

  it("liste et détail : droits et établissements", async () => {
    expect(await listDrafts(as("chef"))).toHaveLength(2);
    await expect(listDrafts(as("staff"))).rejects.toThrow(PermissionDeniedError);
    expect(await listDrafts(as("director", [estB]))).toHaveLength(0);
    expect(await countPendingDrafts(A.ctx)).toBe(2);
    expect(await countPendingDrafts(as("staff"))).toBe(0);
    // Pastille du menu (K-144) : limitée aux établissements de la personne.
    expect(await countPendingDrafts(as("director", [estB]))).toBe(0);
    expect(await countPendingDrafts(as("director", [estA]))).toBe(2);
    expect(await countPendingDrafts(as("director", []))).toBe(0);
    expect(await countPendingDrafts(B.ctx)).toBe(0);
    await expect(getDraft(B.ctx, supDraft)).rejects.toThrow(/introuvable/);
    await expect(getDraft(as("director", [estB]), supDraft)).rejects.toThrow(PermissionDeniedError);
    const d = await getDraft(as("chef"), supDraft);
    expect(d.live!.get(beurre)).toMatchObject({ stock: "2.0000", status: "sous_minimum" });
  });

  it("prix manquant : validation refusée jusqu'à la saisie ; puis bon de commande en brouillon avec les droits du validateur", async () => {
    await expect(validateDraft(A.ctx, selDraft, {}, { today: TODAY })).rejects.toThrow(/fournisseur/);
    await expect(validateDraft(A.ctx, selDraft, { supplierId: sup }, { today: TODAY })).rejects.toThrow(
      /prix unitaire HT manquant/,
    );
    expect(await drafts({ ruleId: rule, status: "pending" })).toHaveLength(2);
    const v = await validateDraft(
      as("chef"),
      selDraft,
      { supplierId: sup2, lines: [{ itemId: sel, amount: "3", unitPriceHt: "0,80" }] },
      { today: TODAY },
    );
    expect(v.entityType).toBe("purchase_order");
    const o = (await getOrder(A.ctx, v.entityId))!;
    expect([o.order.status, o.order.supplierId, o.order.establishmentId, o.order.createdBy]).toEqual([
      "draft",
      sup2,
      estA,
      A.ctx.userId,
    ]); // chef = même compte que le propriétaire ici
    expect(o.lines.map((l) => [l.line.itemId, l.line.quantity, l.line.unitPriceHt])).toEqual([
      [sel, "3.0000", "0.800000"],
    ]);
  });

  it("validation : lignes modifiées, une seule fois ; écarter un brouillon validé refusé ; autre organisation refusée", async () => {
    const chefCtx: AccessContext = { userId: chefId, organizationId: org(), role: "chef", establishmentIds: null };
    await expect(validateDraft(B.ctx, supDraft, {}, { today: TODAY })).rejects.toThrow(/introuvable/);
    await expect(validateDraft(as("director", [estB]), supDraft, {}, { today: TODAY })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(validateDraft(as("staff"), supDraft, {}, { today: TODAY })).rejects.toThrow(PermissionDeniedError);
    const v = await validateDraft(
      chefCtx,
      supDraft,
      {
        expectedDate: "2026-12-02",
        lines: [
          { itemId: beurre, amount: "8", unitPriceHt: "9" },
          { itemId: lait, amount: "0", unitPriceHt: "1.10" },
        ],
      },
      { today: TODAY },
    );
    const o = (await getOrder(A.ctx, v.entityId))!;
    expect([o.order.status, o.order.createdBy, o.order.expectedDate]).toEqual(["draft", chefId, "2026-12-02"]);
    expect(o.lines.map((l) => [l.line.itemId, l.line.quantity])).toEqual([[beurre, "8.0000"]]); // 0 = ligne retirée
    const [d] = await db.select().from(schema.automationDrafts).where(eq(schema.automationDrafts.id, supDraft));
    expect([d!.status, d!.decidedBy, d!.resultEntityType, d!.resultEntityId]).toEqual([
      "validated",
      chefId,
      "purchase_order",
      v.entityId,
    ]);
    await expect(validateDraft(chefCtx, supDraft, {}, { today: TODAY })).rejects.toThrow(/vient d'être traité/);
    await expect(discardDraft(chefCtx, supDraft, "Plus besoin")).rejects.toThrow(/vient d'être traité/);
    const va = await audits("automation.draft_validate");
    expect(va.map((x) => x.userId)).toEqual(expect.arrayContaining([chefId]));
    expect((await audits("purchase_order.create")).some((x) => x.userId === chefId)).toBe(true);
    // Les produits sont maintenant en commande (brouillon) : rien de nouveau, même le lait retiré de la commande reste dans son épisode.
    expect((await runAutomations(org(), TODAY, 12, db, NOW)).drafts).toBe(0);
  });

  it("deux passes en parallèle : un seul brouillon ; écarté : pas recréé ; nouvelle livraison puis nouvelle baisse : nouveau brouillon", async () => {
    await recordLoss(A.ctx, {
      establishmentId: estA,
      itemId: creme,
      lossDate: "2026-11-27",
      quantity: "8",
      unit: "L",
      reason: "casse",
    });
    const [r1, r2] = await Promise.all([
      runAutomations(org(), TODAY, 13, db, NOW),
      runAutomations(org(), TODAY, 13, db, NOW),
    ]);
    expect(r1.drafts + r2.drafts).toBe(1);
    const [d] = await drafts({ ruleId: rule, status: "pending" });
    expect((d!.payload as unknown as PurchaseOrderPayload).lines.map((l) => l.name)).toEqual(["Crème"]);
    await expect(discardDraft(A.ctx, d!.id, "")).rejects.toThrow(/pourquoi/);
    await discardDraft(A.ctx, d!.id, "Commandé par téléphone");
    expect((await runAutomations(org(), TODAY, 14, db, NOW)).drafts).toBe(0);
    expect((await runAutomations(org(), TOMORROW, 9, db, NOW2)).drafts).toBe(0);
    // Livraison de 1 L le 28/11 (toujours sous le minimum) : nouvel épisode, nouveau brouillon (fournisseur du dernier prix).
    await createInvoice(A.ctx, {
      establishmentId: estA,
      supplierId: sup2,
      invoiceNumber: "F-CR",
      invoiceDate: TODAY,
      lines: [line("Crème", "L", "1", "4.20")],
    });
    expect((await runAutomations(org(), TODAY, 15, db, NOW)).drafts).toBe(1);
    const [again] = await drafts({ ruleId: rule, status: "pending" });
    expect((again!.payload as unknown as PurchaseOrderPayload).supplierId).toBe(sup2);
    expect(await audits("automation.draft_discard")).toHaveLength(1);
    await discardDraft(A.ctx, again!.id, "Test terminé");
  });

  it("deuxième règle (tous établissements) : une situation déjà traitée par la première, même écartée, n'est pas reproposée", async () => {
    const other = (
      await createRule(A.ctx, {
        name: "Réassort partout",
        trigger: "stock",
        action: "draft_purchase_order",
        recipientIds: [A.ctx.userId],
      })
    ).id;
    const preview = await previewRule(A.ctx, other, TODAY, undefined, NOW);
    expect(preview[0]!.items.filter((i) => i.detail.startsWith("Bistrot A"))).toHaveLength(0);
    await runAutomations(org(), TODAY, 16, db, NOW);
    expect((await drafts({ ruleId: other })).filter((d) => d.establishmentId === estA)).toHaveLength(0);
    await db.delete(schema.automationRules).where(eq(schema.automationRules.id, other));
  });

  it("validation refusée si un produit est déjà sur une commande en cours (pas deux commandes pour le même besoin)", async () => {
    await db.insert(schema.automationDrafts).values({
      organizationId: org(),
      establishmentId: estA,
      ruleId: null,
      ruleName: "Copie",
      kind: "purchase_order",
      title: "Bon de commande : Crèmerie Martin (1 produit)",
      payload: {
        establishmentId: estA,
        supplierId: sup,
        supplierName: "Crèmerie Martin",
        expectedDate: TOMORROW,
        lines: [
          {
            itemId: farine,
            name: "Farine",
            unit: "kg",
            packSize: null,
            packLabel: null,
            stock: "1",
            minStock: "5",
            targetStock: "10",
            amount: "9",
            unitPriceHt: "1",
            priceSource: "facture",
            occurrenceKey: "po|test",
          },
        ],
      },
      preparedFor: A.ctx.userId,
    });
    const [d] = await drafts({ ruleId: undefined, status: "pending" }).then((l) =>
      l.filter((x) => x.ruleName === "Copie"),
    );
    await expect(validateDraft(A.ctx, d!.id, {}, { today: TODAY })).rejects.toThrow(
      /Déjà sur une commande en cours : Farine/,
    );
    await discardDraft(A.ctx, d!.id, "Test terminé");
  });
});

describe("demande d'avoir (écart de réception)", () => {
  let rule: string, po1: string, po2: string;
  async function receivedOrder(received: string) {
    const id = (await createOrder(A.ctx, { establishmentId: estA, supplierId: sup, expectedDate: "2026-11-24" })).id;
    await saveOrderDraft(A.ctx, id, {
      expectedDate: "2026-11-24",
      lines: [{ itemId: oeufs, amount: "90", unitPriceHt: "0.25" }],
    });
    await sendOrder(A.ctx, id);
    const o = (await getOrder(A.ctx, id))!;
    await receiveOrder(A.ctx, id, {
      receivedDate: "2026-11-25",
      lines: [{ lineId: o.lines[0]!.line.id, receivedQuantity: received, receivedUnitPriceHt: "0.25" }],
    });
    return id;
  }

  it("brouillon préparé ; validé « À envoyer », sans retrait de stock ; plus rien ensuite", async () => {
    po1 = await receivedOrder("60");
    rule = (
      await createRule(A.ctx, {
        name: "Avoirs",
        trigger: "reception",
        action: "draft_credit_request",
        recipientIds: [A.ctx.userId],
      })
    ).id;
    expect((await runAutomations(org(), TODAY, 10, db, NOW)).drafts).toBe(1);
    const [d] = await drafts({ ruleId: rule });
    const p = d!.payload as unknown as CreditPayload;
    expect([
      p.purchaseOrderId,
      p.removeFromStock,
      p.invoiceIds,
      p.lines.map((l) => [l.reason, l.quantity, l.unitPriceHt]),
    ]).toEqual([po1, false, [], [["manquant", "30", "0.25"]]]);
    const losses = await db.select().from(schema.stockLosses).where(eq(schema.stockLosses.organizationId, org()));
    const v = await validateDraft(A.ctx, d!.id, {}, { today: TODAY });
    expect(v.href).toBe(`/achats/avoirs/${v.entityId}`);
    const [cr] = await db.select().from(schema.creditRequests).where(eq(schema.creditRequests.id, v.entityId));
    expect([cr!.status, cr!.purchaseOrderId, cr!.totalHt]).toEqual(["open", po1, "7.5000"]);
    expect(await db.select().from(schema.stockLosses).where(eq(schema.stockLosses.organizationId, org()))).toHaveLength(
      losses.length,
    ); // stock inchangé
    expect((await runAutomations(org(), TODAY, 11, db, NOW)).drafts).toBe(0);
  });

  it("une facture liée après coup : nouvelle occurrence", async () => {
    po2 = await receivedOrder("80");
    expect((await runAutomations(org(), TODAY, 12, db, NOW)).drafts).toBe(1);
    const [d] = await drafts({ ruleId: rule, status: "pending" });
    expect((d!.payload as unknown as CreditPayload).purchaseOrderId).toBe(po2);
    await discardDraft(A.ctx, d!.id, "Fournisseur prévenu par téléphone");
    expect((await runAutomations(org(), TODAY, 13, db, NOW)).drafts).toBe(0);
    await createInvoice(A.ctx, {
      establishmentId: estA,
      supplierId: sup,
      invoiceNumber: "F-OE",
      invoiceDate: "2026-11-26",
      purchaseOrderId: po2,
      lines: [line("Œufs", "pièce", "90", "0.25")],
    });
    expect((await runAutomations(org(), TODAY, 14, db, NOW)).drafts).toBe(1);
    const [n] = await drafts({ ruleId: rule, status: "pending" });
    const p = n!.payload as unknown as CreditPayload;
    expect(p.invoiceIds).toHaveLength(1);
    expect(p.invoiceId).toBe(p.invoiceIds[0]);
    expect(p.lines.map((l) => l.reason)).toContain("erreur_quantite"); // 90 facturés, 80 reçus
    await discardDraft(A.ctx, n!.id, "Test terminé");
  });
});

describe("demande d'intervention", () => {
  let rule: string, four: string, hotte: string, issue: string;
  it("panne ouverte et entretien dépassé : un brouillon chacun ; validation = prise en charge, rien n'est envoyé", async () => {
    four = (
      await saveEquipment(A.ctx, null, { establishmentId: estA, name: "Four mixte", kind: "autre", tempTracked: false })
    ).id;
    await saveEquipmentDetails(A.ctx, four, {
      brand: "Marque fictive",
      model: "M-10",
      serialNumber: "SN-1",
      warrantyUntil: "2027-06-30",
      servicePartner: "Froid Service",
      servicePhone: "01 23 45 67 89",
    });
    hotte = (
      await saveEquipment(A.ctx, null, { establishmentId: estA, name: "Hotte", kind: "autre", tempTracked: false })
    ).id;
    await saveEquipmentDetails(A.ctx, hotte, { installedOn: "2025-01-10", serviceEveryMonths: "6" });
    issue = (
      await reportIssue(
        A.ctx,
        { equipmentId: four, title: "Ne chauffe plus", description: "Porte bloquée", severity: "bloquant" },
        null,
      )
    ).id;
    rule = (
      await createRule(A.ctx, {
        name: "Pannes",
        trigger: "maintenance",
        action: "draft_maintenance_request",
        recipientIds: [A.ctx.userId, chefId],
      })
    ).id;
    expect((await runAutomations(org(), TODAY, 10, db, NOW)).drafts).toBe(2);
    const list = await drafts({ ruleId: rule });
    const onIssue = list.find((d) => (d.payload as { issueId: string | null }).issueId === issue)!;
    const service = list.find((d) => (d.payload as { issueId: string | null }).issueId === null)!;
    const text = (onIssue.payload as { text: string }).text;
    expect(text).toContain("Ne chauffe plus");
    expect(text).toContain("n° de série SN-1");
    expect(text).toContain("Sous garantie : oui, jusqu'au 30/06/2027");
    expect((service.payload as { text: string; nextDue: string }).nextDue).toBe("2025-07-10");
    const occ = await db
      .select()
      .from(schema.automationOccurrences)
      .where(eq(schema.automationOccurrences.ruleId, rule));
    expect(occ.map((o) => o.occurrenceKey).sort()).toEqual([`mi|issue:${issue}`, `mi|service:${hotte}|2025-07-10`]);
    const v = await validateDraft(A.ctx, onIssue.id, {}, { today: TODAY });
    expect(v.tel).toBe("tel:+33123456789");
    expect(v.text).toContain("Merci de nous proposer un créneau");
    expect((await getIssue(A.ctx, issue)).status).toBe("en_cours");
    expect(await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, org()))).toHaveLength(
      0,
    );
    expect((await runAutomations(org(), TOMORROW, 10, db, NOW2)).drafts).toBe(0);
    // Pastille du menu (K-144) : la comptable (achats sans maintenance) ne compte pas la demande d'intervention en attente.
    const pendingMaintenance = (await drafts({ kind: "maintenance_request", status: "pending" })).length;
    expect(pendingMaintenance).toBe(1);
    expect(await countPendingDrafts(as("accountant"))).toBe((await countPendingDrafts(A.ctx)) - pendingMaintenance);
    await discardDraft(A.ctx, service.id, "Entretien déjà planifié");
  });
});

describe("droits du créateur, arrêt d'urgence, démo, expiration", () => {
  it("créateur rétrogradé ou désactivé : rien n'est préparé ; créateur limité à A : rien pour B", async () => {
    await saveStockSettings(A.ctx, estB, [{ itemId: beurre, minStock: "5", targetStock: "12" }]);
    const dir = await member("directeur-brouillons", "director");
    const dirCtx: AccessContext = { userId: dir, organizationId: org(), role: "director", establishmentIds: null };
    const r1 = (
      await createRule(dirCtx, {
        name: "Réassort B",
        trigger: "stock",
        action: "draft_purchase_order",
        establishmentId: estB,
        recipientIds: [dir],
      })
    ).id;
    await db.update(schema.memberships).set({ role: "manager" }).where(eq(schema.memberships.userId, dir));
    await runAutomations(org(), TODAY, 16, db, NOW);
    expect(await drafts({ ruleId: r1 })).toHaveLength(0);
    await db.update(schema.memberships).set({ role: "director" }).where(eq(schema.memberships.userId, dir));
    await db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, dir));
    await runAutomations(org(), TODAY, 16, db, NOW);
    expect(await drafts({ ruleId: r1 })).toHaveLength(0);
    await db.delete(schema.automationRules).where(eq(schema.automationRules.id, r1));

    const limited = await member("directrice-a", "director", [estA]);
    const r2 = (
      await createRule(
        { userId: limited, organizationId: org(), role: "director", establishmentIds: [estA] },
        { name: "Réassort partout", trigger: "stock", action: "draft_purchase_order", recipientIds: [limited] },
      )
    ).id;
    await runAutomations(org(), TODAY, 16, db, NOW);
    expect((await drafts({ ruleId: r2 })).filter((d) => d.establishmentId === estB)).toHaveLength(0);
    await db.delete(schema.automationRules).where(eq(schema.automationRules.id, r2));
  });

  it("règle d'une autre personne passée en « préparer » par une directrice limitée à A : elle en devient l'auteur, rien pour B", async () => {
    const r = (await createRule(A.ctx, { name: "Prévenir stock", trigger: "stock", recipientIds: [A.ctx.userId] })).id;
    const lim = await member("directrice-a2", "director", [estA]);
    const after = await updateRule(
      { userId: lim, organizationId: org(), role: "director", establishmentIds: [estA] },
      r,
      {
        name: "Réassort détourné",
        trigger: "stock",
        action: "draft_purchase_order",
        recipientIds: [lim, A.ctx.userId],
      },
    );
    expect(after.createdBy).toBe(lim);
    await runAutomations(org(), TODAY, 16, db, NOW);
    expect((await drafts({ ruleId: r })).filter((d) => d.establishmentId === estB)).toHaveLength(0);
    await db.delete(schema.automationRules).where(eq(schema.automationRules.id, r));
  });

  it("arrêt d'urgence : aucun brouillon ; déclenché entre le calcul et la transaction : ni brouillon ni occurrence", async () => {
    const rule = await createRule(A.ctx, {
      name: "Réassort B",
      trigger: "stock",
      action: "draft_purchase_order",
      establishmentId: estB,
      recipientIds: [A.ctx.userId],
    });
    await setPaused(A.ctx, true, "Inventaire en cours");
    expect(await runAutomations(org(), TODAY, 10, db, NOW)).toMatchObject({ paused: true, drafts: 0 });
    await setPaused(A.ctx, false, null);
    const res = await prepareDrafts(rule, TODAY, NOW, db, {
      beforeTransaction: () => setPaused(A.ctx, true, "Arrêt pendant la passe"),
    });
    expect(res.drafts).toBe(0);
    expect(await drafts({ ruleId: rule.id })).toHaveLength(0);
    expect(
      await db.select().from(schema.automationOccurrences).where(eq(schema.automationOccurrences.ruleId, rule.id)),
    ).toHaveLength(0);
    await setPaused(A.ctx, false, null);
    // Après la reprise : préparé normalement, e-mail court si la boîte est configurée (organisation réelle).
    await db.insert(schema.integrationConnections).values({
      organizationId: org(),
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "resto.test@example.com", senderName: "Bistrot", appUrl: "http://localhost:3000" },
    });
    await db.update(schema.automationRules).set({ byEmail: true }).where(eq(schema.automationRules.id, rule.id));
    const r = await runAutomations(org(), TODAY, 10, db, NOW);
    expect([r.drafts, r.emailed]).toEqual([1, 1]);
    const mails = await db
      .select()
      .from(schema.emailOutbox)
      .where(
        and(eq(schema.emailOutbox.organizationId, org()), eq(schema.emailOutbox.kind, "automatisation_brouillon")),
      );
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain("/automatisations/brouillons/");
    expect(mails[0]!.text).not.toMatch(/Crèmerie/); // aucun contact ni nom de fournisseur dans l'e-mail
  });

  it("organisation de démonstration : brouillon préparé, aucun e-mail", async () => {
    const D = await makeTenant("Demo");
    await db
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, D.ctx.organizationId));
    const co = await createCompany(D.ctx, { legalName: "Démo SAS" });
    const est = (await createEstablishment(D.ctx, { companyId: co.id, name: "Démo" })).id;
    const s = (await createSupplier(D.ctx, { name: "Fournisseur démo" })).id;
    await createInvoice(D.ctx, {
      establishmentId: est,
      supplierId: s,
      invoiceNumber: "D1",
      invoiceDate: "2026-11-15",
      lines: [line("Riz", "kg", "1", "2.00")],
    });
    const riz = (
      await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.organizationId, D.ctx.organizationId))
    )[0]!.id;
    const inv = (await createInventory(D.ctx, { establishmentId: est, countDate: "2026-11-20" })).id;
    await saveInventoryCounts(D.ctx, inv, [{ itemId: riz, quantity: "1" }]);
    await validateInventory(D.ctx, inv);
    await saveStockSettings(D.ctx, est, [{ itemId: riz, minStock: "3" }]);
    await db.insert(schema.integrationConnections).values({
      organizationId: D.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "demo@example.com", senderName: "Démo", appUrl: "http://localhost:3000" },
    });
    await createRule(D.ctx, {
      name: "Réassort démo",
      trigger: "stock",
      action: "draft_purchase_order",
      recipientIds: [D.ctx.userId],
      byEmail: true,
    });
    const r = await runAutomations(D.ctx.organizationId, TODAY, 10, db, NOW);
    expect([r.drafts, r.emailed]).toEqual([1, 0]);
    expect(
      await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, D.ctx.organizationId)),
    ).toHaveLength(0);
  });

  it("brouillon en attente depuis plus de 14 jours : expiré (jamais supprimé), journalisé ; règle supprimée : brouillons gardés", async () => {
    const pending = await drafts({ status: "pending" });
    expect(pending.length).toBeGreaterThan(0);
    await db
      .update(schema.automationDrafts)
      .set({ createdAt: new Date("2026-11-01T10:00:00Z") })
      .where(
        inArray(
          schema.automationDrafts.id,
          pending.map((d) => d.id),
        ),
      );
    expect(await expireStaleDrafts(NOW)).toBeGreaterThanOrEqual(pending.length);
    expect(await drafts({ status: "pending" })).toHaveLength(0);
    expect((await audits("automation.draft_expire")).length).toBe(pending.length);
    const all = await drafts();
    await db.delete(schema.automationRules).where(eq(schema.automationRules.organizationId, org()));
    const kept = await drafts();
    expect(kept).toHaveLength(all.length);
    expect(kept.every((d) => d.ruleId === null && d.ruleName.length > 0)).toBe(true);
    await expect(validateDraft(A.ctx, kept[0]!.id, {}, { today: TODAY })).rejects.toThrow(AutomationError);
  });
});
