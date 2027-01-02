/** Coupure au milieu d'un geste (audit 360°, chantier 13, tour 116) : ce qui est déjà enregistré ne ment pas. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createMenuFromSales, menuCandidates } from "@/lib/services/account/setup-autofill";
import { createItemFromInvoiceLabel } from "@/lib/services/finance/pennylane-prices";
import { importSalesFile } from "@/lib/services/finance/sales";
import { approveOrder, createOrder, saveOrderDraft, sendOrRequestApproval } from "@/lib/services/purchasing/orders";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveBudgets } from "@/lib/services/purchasing/purchase-budgets";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { publishedPlanningPdf } from "@/lib/services/team/planning-impression";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const dessin = vi.hoisted(() => ({ panne: false }));
vi.mock("@/lib/team/planning-pdf", async (vrai) => {
  const m = await vrai<typeof import("@/lib/team/planning-pdf")>();
  return {
    ...m,
    renderPlanningPdf: (...a: Parameters<typeof m.renderPlanningPdf>) => {
      if (dessin.panne) throw new Error("coupure");
      return m.renderPlanningPdf(...a);
    },
  };
});

/** La base ne répond plus après `n` transactions réussies. */
const coupeApres = (n: number): DB => {
  let left = n;
  return new Proxy(db, {
    get(target, key) {
      const v = Reflect.get(target, key) as unknown;
      if (key === "transaction")
        return (...a: Parameters<DB["transaction"]>) => {
          if (left-- <= 0) return Promise.reject(new Error("coupure"));
          return target.transaction(...a);
        };
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
};

let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Coupure");
  const co = await createCompany(A.ctx, { legalName: "Coupure SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Paris" })).id;
});
beforeEach(() => {
  dessin.panne = false;
});
afterAll(async () => {
  await pool.end();
});

it("commande validée : le nom de qui l'a validée part avec elle (C13-226)", async () => {
  const cook = await makeTenant("Chef");
  await db
    .insert(schema.memberships)
    .values({ organizationId: A.org.id, userId: cook.userId, role: "chef", allEstablishments: true });
  const chef: AccessContext = {
    userId: cook.userId,
    organizationId: A.org.id,
    role: "chef",
    establishmentIds: null,
  };
  const supplierId = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  const itemId = (
    await createProduct(A.ctx, {
      name: "Beurre",
      unit: "kg",
      category: "food",
      family: "Crèmerie",
      defaultSupplierId: supplierId,
    })
  ).id;
  await saveBudgets(A.ctx, est, { cuisine: "100" });
  const expectedDate = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  const { id } = await createOrder(chef, { establishmentId: est, supplierId, expectedDate });
  await saveOrderDraft(chef, id, { expectedDate, lines: [{ itemId, amount: "20", unitPriceHt: "10" }] });
  expect((await sendOrRequestApproval(chef, id)).sent).toBe(false);

  await approveOrder(A.ctx, id, coupeApres(1)).catch(() => null);
  const [o] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, id));
  expect(o).toMatchObject({ status: "sent", approvedBy: A.ctx.userId });
  expect(o!.approvedAt).not.toBeNull();
  const traces = await db
    .select({ after: schema.auditLog.after })
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entityId, id), eq(schema.auditLog.action, "purchase_order.approve")));
  expect(traces.map((t) => (t.after as { number: string }).number)).toEqual([o!.number]);
});

it("planning publié de nouveau, PDF raté : jamais l'ancienne version, et il se refait à l'ouverture (C13-227)", async () => {
  const employeeId = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Nora",
      birthName: "Exemple",
    } as Parameters<typeof createEmployee>[1])
  ).id;
  const monday = "2027-03-01";
  const shift = (date: string, startTime: string, endTime: string) =>
    createShift(A.ctx, {
      establishmentId: est,
      employeeId,
      team: "Salle",
      date,
      startTime,
      endTime,
      breakMinutes: 0,
    } as Parameters<typeof createShift>[1]);
  const archive = async () => {
    const pdf = await publishedPlanningPdf(A.ctx, est, monday);
    return pdf && (await extractText(await getDocumentProxy(pdf.bytes), { mergePages: true })).text;
  };
  await shift(monday, "10:00", "15:00");
  await setWeekPublished(A.ctx, est, monday, true);
  expect(await archive()).toContain("10:00-15:00");

  await shift("2027-03-02", "11:15", "16:30");
  dessin.panne = true;
  // L'équipe est prévenue : la publication ne se dit pas en échec.
  await setWeekPublished(A.ctx, est, monday, true);
  dessin.panne = false;
  expect(await archive()).toContain("11:15-16:30");

  // Modifiée depuis, sans archive : rien plutôt qu'une version jamais publiée.
  dessin.panne = true;
  await setWeekPublished(A.ctx, est, monday, true);
  dessin.panne = false;
  await shift("2027-03-03", "09:45", "14:20");
  expect(await archive()).toBeNull();
});

it("produit créé depuis une facture : jamais le produit sans son lien, recommencer marche (C13-228)", async () => {
  const input = {
    establishmentId: est,
    supplier: "Épices du Sud",
    label: "Fleur de sel Guérande",
    name: "Fleur de sel",
    unit: "kg" as const,
    category: "food" as const,
  };
  const liens = async () =>
    db
      .select({ itemId: schema.invoiceLabelLinks.itemId })
      .from(schema.invoiceLabelLinks)
      .where(eq(schema.invoiceLabelLinks.organizationId, A.ctx.organizationId));
  const produits = async () =>
    db
      .select({ itemId: schema.purchaseItems.id })
      .from(schema.purchaseItems)
      .where(
        and(eq(schema.purchaseItems.organizationId, A.ctx.organizationId), eq(schema.purchaseItems.name, input.name)),
      );
  await createItemFromInvoiceLabel(A.ctx, input, coupeApres(1)).catch(() => null);
  expect(await liens()).toEqual(await produits());
  await createItemFromInvoiceLabel(A.ctx, { ...input, label: "Poivre long", name: "Poivre long" }, db);
  expect(await liens()).toHaveLength(2);
});

it("carte reprise des ventes : jamais une fiche sans ses ventes (C13-228)", async () => {
  await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes-v2.csv",
    content: readFileSync(path.join(import.meta.dirname, "../fixtures/ventes-v2.csv"), "utf8"),
    today: "2026-11-29",
  });
  const picks = (await menuCandidates(A.ctx)).map((c) => ({ key: c.key }));
  expect(picks.length).toBeGreaterThan(2);
  await createMenuFromSales(A.ctx, picks, coupeApres(1)).catch(() => null);
  const org = A.ctx.organizationId;
  const fiches = async () =>
    (await db.select({ id: schema.recipes.id }).from(schema.recipes).where(eq(schema.recipes.organizationId, org)))
      .map((r) => r.id)
      .sort();
  const reliees = async () =>
    (
      await db
        .select({ id: schema.salesProductRecipes.recipeId })
        .from(schema.salesProductRecipes)
        .where(eq(schema.salesProductRecipes.organizationId, org))
    )
      .map((r) => r.id)
      .sort();
  expect(await fiches()).toHaveLength(1);
  expect(await reliees()).toEqual(await fiches());
  await createMenuFromSales(A.ctx, picks);
  expect(await fiches()).toHaveLength(picks.length);
  expect(await reliees()).toEqual(await fiches());
});
