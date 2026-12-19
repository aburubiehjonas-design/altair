import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice, createSupplier } from "@/lib/services/purchasing/purchases";
import { createProduct } from "@/lib/services/purchasing/products";
import { importSalesFile } from "@/lib/services/finance/sales";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { setProductMapping } from "@/lib/services/purchasing/sales-recipes";
import { listRecommendations } from "@/lib/services/steering/recommendations";
import {
  applyPriceChange,
  getAiAction,
  listAiActions,
  preparePriceChange,
  type PriceChangePayload,
} from "@/lib/services/steering/ai-actions";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, burger: string;
const TODAY = "2026-11-28";
const KEY = "burger maison";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Prix");
  const co = await createCompany(A.ctx, { legalName: "Prix SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Halles" })).id;
  const steak = (await createProduct(A.ctx, { name: "Steak haché", unit: "kg", category: "food" })).id;
  const laitue = (await createProduct(A.ctx, { name: "Laitue", unit: "kg", category: "food" })).id;
  const l = (label: string, price: string) => ({
    label,
    category: "food" as const,
    quantity: "10",
    unit: "kg" as const,
    unitPriceHt: price,
    vatRate: "5,5",
    trackPrice: true,
  });
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "H1",
    invoiceDate: "2026-11-01",
    lines: [l("Steak haché", "20.00"), l("Laitue", "5.00")],
  });
  burger = (
    await saveRecipe(A.ctx, null, {
      name: "Burger",
      course: "plat",
      portions: "1",
      sellingPriceTtc: "13,20",
      vatRate: "0.10",
      lines: [{ itemId: steak, quantity: "150", unit: "g" }],
    })
  ).id; // coût 3,00
  const salade = (
    await saveRecipe(A.ctx, null, {
      name: "Salade",
      course: "plat",
      portions: "1",
      sellingPriceTtc: "17,60",
      vatRate: "0.10",
      lines: [{ itemId: laitue, quantity: "200", unit: "g" }],
    })
  ).id; // coût 1,00
  // 100 burgers à 12,00 HT (marge 9) et 20 salades à 16,00 HT (marge 15) : marge moyenne 10, le burger est un « cheval de labour ».
  await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes.csv",
    format: "v2",
    today: TODAY,
    content: [
      "type_ligne;date;heure;reference;produit;quantite;montant_ttc;taux_tva",
      "article;2026-11-10;12:00;T-1;Burger maison;100;1320,00;10",
      "article;2026-11-10;12:30;T-2;Salade;20;352,00;10",
    ].join("\n"),
  });
  await setProductMapping(A.ctx, { label: "Burger maison", recipeId: burger, portionsPerSale: "1" });
  await setProductMapping(A.ctx, { label: "Salade", recipeId: salade, portionsPerSale: "1" });
});
afterAll(async () => {
  await pool.end();
});

describe("Nouveau prix d'un plat (niveau 2)", () => {
  it("la recommandation propose l'action, recalculée côté serveur", async () => {
    const r = await listRecommendations(A.ctx, [est], TODAY);
    const reco = r.items.find((x) => x.id === `carte.prix.${KEY}`)!;
    expect(reco.proposal).toEqual({ kind: "price_change", matchKey: KEY });
    expect(reco.action).toMatch(/13,00\s€ \(\+1,00\s€\)/);
    const { id, created } = await preparePriceChange(A.ctx, { matchKey: KEY }, TODAY);
    expect(created).toBe(true);
    const a = await getAiAction(A.ctx, id);
    const p = a.payload as unknown as PriceChangePayload;
    expect(p).toMatchObject({
      recipeId: burger,
      averagePriceHt: "12.00",
      unitCost: "3.00",
      groupMargin: "10.00",
      targetPriceHt: "13.00",
      proposedPriceTtc: "14.30",
      currentPriceTtc: "13.20",
      quantity: "100",
    });
    expect(await preparePriceChange(A.ctx, { matchKey: KEY }, TODAY)).toEqual({ id, created: false });
  });

  it("refus : plat non concerné, rôle sans droits", async () => {
    await expect(preparePriceChange(A.ctx, { matchKey: "salade" }, TODAY)).rejects.toThrow(/plus signalé/);
    await expect(preparePriceChange(A.ctx, { matchKey: "inconnu" }, TODAY)).rejects.toThrow(/aucune fiche/);
    await expect(preparePriceChange({ ...A.ctx, role: "chef" }, { matchKey: KEY }, TODAY)).rejects.toThrow(
      PermissionDeniedError,
    );
    // Le chef n'a ni l'assistant ni « sales.view » : ces actions révèlent le chiffre d'affaires.
    await expect(listAiActions({ ...A.ctx, role: "chef" })).rejects.toThrow(PermissionDeniedError);
  });

  it("application : prix corrigé écrit sur la fiche, audit avant / après, une seule fois", async () => {
    const [a] = await listAiActions(A.ctx, { status: "pending" });
    await expect(applyPriceChange(A.ctx, a!.id, { priceTtc: "0" })).rejects.toThrow(/Prix TTC invalide/);
    await expect(applyPriceChange({ ...A.ctx, role: "viewer" }, a!.id, { priceTtc: "14,50" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await applyPriceChange(A.ctx, a!.id, { priceTtc: "14,50" });
    const [r] = await db.select().from(schema.recipes).where(eq(schema.recipes.id, burger));
    expect(r!.sellingPriceTtc).toBe("14.5000");
    expect(await getAiAction(A.ctx, a!.id)).toMatchObject({ status: "applied" });
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "recipe.price_update"), eq(schema.auditLog.entityId, burger)));
    expect(audit).toMatchObject({ after: { sellingPriceTtc: "14.50" } });
    expect((audit!.before as { sellingPriceTtc: string }).sellingPriceTtc).toBe("13.2000");
    await expect(applyPriceChange(A.ctx, a!.id, { priceTtc: "14,50" })).rejects.toThrow(/déjà été traitée/);
  });
});
