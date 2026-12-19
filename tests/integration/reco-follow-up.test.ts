import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { ZodError } from "zod";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice, createSupplier } from "@/lib/services/purchasing/purchases";
import { createProduct } from "@/lib/services/purchasing/products";
import { importSalesFile } from "@/lib/services/finance/sales";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { setProductMapping } from "@/lib/services/purchasing/sales-recipes";
import { listRecommendations } from "@/lib/services/steering/recommendations";
import {
  AiActionError,
  applyPriceChange,
  dismissRecommendation,
  preparePriceChange,
  restoreRecommendation,
} from "@/lib/services/steering/ai-actions";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, burger: string;
const TODAY = "2026-11-28";
const KEY = "burger maison";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Suivi");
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

const ID = `carte.prix.${KEY}`;

describe("Suivi des recommandations (ignorées, traitées)", () => {
  it("ignorer : disparaît de la liste jusqu'à l'échéance, avec raison, auteur et audit", async () => {
    expect((await listRecommendations(A.ctx, [est], TODAY)).items.some((x) => x.id === ID)).toBe(true);
    const { until } = await dismissRecommendation(
      A.ctx,
      { recoId: ID, title: "Burger : prix à revoir", reason: "Prix revu en janvier", days: "30" },
      TODAY,
    );
    expect(until).toBe("2026-12-28");
    const r = await listRecommendations(A.ctx, [est], TODAY);
    expect(r.items.some((x) => x.id === ID)).toBe(false);
    expect(r.ignored).toHaveLength(1);
    expect(r.ignored[0]).toMatchObject({ recoId: ID, reason: "Prix revu en janvier", until: "2026-12-28" });
    expect(r.ignored[0]!.reco?.id).toBe(ID);
    // Le total des gains ne compte plus la recommandation ignorée.
    expect(r.total).toBeNull();
    const [log] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "ai.reco_dismiss")));
    expect(log?.after).toMatchObject({ recoId: ID, until: "2026-12-28" });
    // Ignorer de nouveau remplace la raison et la durée (pas de doublon).
    await dismissRecommendation(
      A.ctx,
      { recoId: ID, title: "Burger : prix à revoir", reason: "Attente nouvelle carte", days: "7" },
      TODAY,
    );
    const again = await listRecommendations(A.ctx, [est], TODAY);
    expect(again.ignored).toHaveLength(1);
    expect(again.ignored[0]).toMatchObject({ reason: "Attente nouvelle carte", until: "2026-12-05" });
    // À l'échéance (date exclue), elle revient si les chiffres la justifient toujours.
    expect((await listRecommendations(A.ctx, [est], "2026-12-05")).items.some((x) => x.id === ID)).toBe(true);
  });

  it("refus : saisie invalide, rôle sans droit sur le domaine", async () => {
    await expect(
      dismissRecommendation(A.ctx, { recoId: "autre.x", title: "t", reason: "raison", days: "30" }, TODAY),
    ).rejects.toThrow(ZodError);
    await expect(
      dismissRecommendation(A.ctx, { recoId: ID, title: "t", reason: "ok", days: "30" }, TODAY),
    ).rejects.toThrow(ZodError);
    await expect(
      dismissRecommendation(A.ctx, { recoId: ID, title: "t", reason: "raison", days: "12" }, TODAY),
    ).rejects.toThrow(ZodError);
    // Le comptable lit la carte mais ne peut pas changer les fiches : il ne peut pas ignorer une recommandation de carte.
    await expect(
      dismissRecommendation(
        { ...A.ctx, role: "accountant" },
        { recoId: ID, title: "t", reason: "raison", days: "30" },
        TODAY,
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(restoreRecommendation({ ...A.ctx, role: "accountant" }, ID)).rejects.toThrow(PermissionDeniedError);
  });

  it("rétablir : la recommandation revient tout de suite", async () => {
    await restoreRecommendation(A.ctx, ID);
    const r = await listRecommendations(A.ctx, [est], TODAY);
    expect(r.items.some((x) => x.id === ID)).toBe(true);
    expect(r.ignored).toHaveLength(0);
    await expect(restoreRecommendation(A.ctx, ID)).rejects.toThrow(AiActionError);
  });

  it("traitée : action en attente affichée, puis masquée 30 jours après application", async () => {
    const { id } = await preparePriceChange(A.ctx, { matchKey: KEY }, TODAY);
    const withPending = await listRecommendations(A.ctx, [est], TODAY);
    expect(withPending.items.find((x) => x.id === ID)?.follow).toMatchObject({ actionId: id, status: "pending" });
    await applyPriceChange(A.ctx, id, { priceTtc: "14,50" });
    const r = await listRecommendations(A.ctx, [est], TODAY);
    expect(r.items.some((x) => x.id === ID)).toBe(false);
    expect(r.treated.map((x) => [x.id, x.follow.status])).toEqual([[ID, "applied"]]);
    // Plus de 30 jours après la décision, elle revient si elle est toujours justifiée par les ventes.
    // La décision est datée de l'horloge réelle : « plus tard » se compte depuis aujourd'hui (le 16/12/2026, une date fixe au 15/01/2027
    // tombait à 30 jours pile et faisait échouer le test).
    const later = await listRecommendations(
      A.ctx,
      [est],
      new Date(Date.now() + 31 * 86_400_000).toISOString().slice(0, 10),
    );
    expect(later.treated).toHaveLength(0);
  });
});
