import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { kitchenLabels, purchaseItems, shifts } from "@/lib/db/schema";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { createEmployee } from "@/lib/services/team/team";
import { savePayrollParameters } from "@/lib/services/team/payroll-cost";
import {
  cancelKitchenLabel,
  freePreparations,
  labelChoices,
  labelPreparers,
  labelsForPrint,
  labelsForSignedPrint,
  listKitchenLabels,
  printKitchenLabel,
  saveShelfLife,
} from "@/lib/services/haccp/kitchen-labels";
import { cancelTrace } from "@/lib/services/haccp/haccp-trace";
import { listTraces, tracePage } from "@/lib/services/haccp/haccp-trace-lecture";
import { searchLot } from "@/lib/services/haccp/haccp-lot-search";
import {
  cancelStaffMeal,
  mealBeneficiaryChoices,
  recordStaffMeals,
  staffMealRecap,
} from "@/lib/services/haccp/staff-meals";
import { renderKitchenLabelsPdf } from "@/lib/haccp/label-pdf";
import { allergensToCheck, compositionText } from "@/lib/haccp/kitchen-labels";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { PDFDocument } from "pdf-lib";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: AccessContext, chef: AccessContext;
let creme: string,
  beurre: string,
  farine: string,
  poulet: string,
  sauce: string,
  plat: string,
  eva: string,
  max: string;
const NOW = new Date("2026-12-01T10:30:00Z");
const all = { from: "2020-01-01", to: "2030-12-31" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Étiquettes");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Étiquettes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  cook = { ...A.ctx, role: "cuisine" };
  chef = { ...A.ctx, role: "chef" };
  const sup = (await createSupplier(A.ctx, { name: "Halles" })).id;
  creme = (await createProduct(A.ctx, { name: "Crème fraîche", unit: "kg", category: "food", allergens: ["lait"] })).id;
  beurre = (await createProduct(A.ctx, { name: "Beurre doux", unit: "kg", category: "food", allergens: ["lait"] })).id;
  farine = (await createProduct(A.ctx, { name: "Farine de blé", unit: "kg", category: "food", allergens: ["gluten"] }))
    .id;
  poulet = (await createProduct(A.ctx, { name: "Suprême de volaille", unit: "kg", category: "food" })).id;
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
    lines: [
      l("Crème fraîche", "6.00"),
      l("Beurre doux", "10.00"),
      l("Farine de blé", "1.00"),
      l("Suprême de volaille", "12.00"),
    ],
  });
  // Sauce : 50 g de farine, 400 g de crème, 100 g de beurre → crème, beurre, farine dans l'ordre décroissant.
  sauce = (
    await saveRecipe(A.ctx, null, {
      name: "Sauce suprême",
      course: "preparation",
      portions: "4",
      lines: [
        { itemId: farine, quantity: "50", unit: "g" },
        { itemId: creme, quantity: "400", unit: "g" },
        { itemId: beurre, quantity: "100", unit: "g" },
      ],
    })
  ).id;
  plat = (
    await saveRecipe(A.ctx, null, {
      name: "Volaille sauce suprême",
      course: "plat",
      portions: "1",
      sellingPriceTtc: "19,00",
      vatRate: "0.10",
      lines: [
        { itemId: poulet, quantity: "180", unit: "g" },
        { subRecipeId: sauce, quantity: "1", unit: "portion" },
      ],
    })
  ).id;
  eva = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Eva",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12",
      },
    })
  ).id;
  max = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Max",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Commis", weeklyHours: "35", hourlyRateGross: "12" },
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("étiquettes cuisine", () => {
  it("étiqueteuse v0.319 : préparateur choisi imprimé, équipe du jour en premier, impression signée limitée à l'organisation", async () => {
    // C01-217 : la durée remplacée reste au journal.
    await saveShelfLife(A.ctx, { target: "recipe", id: plat, days: "4" });
    await saveShelfLife(A.ctx, { target: "recipe", id: plat, days: "2" });
    const saved = await db
      .select({ before: schema.auditLog.before, after: schema.auditLog.after })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "kitchen_label.shelf_life"), eq(schema.auditLog.entityId, plat)));
    expect(
      saved.map((x) => [(x.before as { days: number | null }).days, (x.after as { days: number }).days]),
    ).toContainEqual([4, 2]);
    await db.insert((await import("@/lib/db/schema")).shifts).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      employeeId: max,
      team: "Cuisine",
      date: "2026-12-11",
      startTime: "09:00",
      endTime: "15:00",
      createdBy: A.ctx.userId,
    });
    // C01-216 : planifiée ce jour-là dans un autre restaurant, elle n'est pas « du jour » ici.
    const [{ companyId }] = (await db
      .select({ companyId: schema.establishments.companyId })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, est))) as [{ companyId: string }];
    const ailleurs = (await createEstablishment(A.ctx, { companyId, name: "Ailleurs" })).id;
    await db.insert(schema.shifts).values({
      organizationId: A.ctx.organizationId,
      establishmentId: ailleurs,
      employeeId: eva,
      team: "Cuisine",
      date: "2026-12-11",
      startTime: "09:00",
      endTime: "15:00",
      createdBy: A.ctx.userId,
    });
    const prep = await labelPreparers(cook, est, "2026-12-11");
    expect(prep.map((p) => [p.name, p.today])).toEqual([
      ["Max F.", true],
      ["Eva E.", false],
    ]);
    const r = await printKitchenLabel(
      cook,
      { establishmentId: est, kind: "production", recipeId: plat, preparedBy: "Max F." },
      new Date("2026-12-11T09:30:00Z"),
    );
    const { labels } = await labelsForSignedPrint(A.ctx.organizationId, [r.id]);
    expect(labels[0]!.printedBy).toBe("Max F.");
    expect(
      (await listKitchenLabels(A.ctx, est, { search: r.lotNumber }, new Date("2026-12-11T10:00:00Z")))[0]!.by,
    ).toBe("Max F.");
    // Un jeton d'une autre organisation ne sert rien.
    await expect(labelsForSignedPrint(B.ctx.organizationId, [r.id])).rejects.toThrow(/introuvable/);
    await cancelKitchenLabel(A.ctx, r.id, "Essai");
  });

  it("préparation maison : durée obligatoire, composition INCO ordonnée, allergènes, lot automatique", async () => {
    await expect(
      printKitchenLabel(cook, { establishmentId: est, kind: "production", recipeId: sauce }, NOW),
    ).rejects.toThrow(/Durée de conservation/);
    const a = await printKitchenLabel(
      cook,
      { establishmentId: est, kind: "production", recipeId: sauce, days: "3", quantity: "2 L" },
      NOW,
    );
    expect(a.lotNumber).toBe("L261201-01");
    expect(a.dlc).toBe("2026-12-04");
    const b = await printKitchenLabel(
      cook,
      { establishmentId: est, kind: "production", recipeId: plat, days: 2, copies: 3, format: "102x152" },
      NOW,
    );
    expect(b.lotNumber).toBe("L261201-02");
    const [row] = await listKitchenLabels(A.ctx, est, { search: "L261201-02" }, NOW);
    expect(row!.allergens).toEqual(["gluten", "lait"]);
    const { labels } = await labelsForPrint(A.ctx, [b.id]);
    expect(compositionText(labels[0]!.ingredients)).toBe(
      "Suprême de volaille, Sauce suprême [Crème fraîche (lait), Beurre doux (lait), Farine de blé (gluten)]",
    );
    // C01-096 : aucun produit vérifié sur l'emballage : l'étiquette et l'écran de choix disent que la liste reste à vérifier.
    expect(allergensToCheck(labels[0]!.ingredients)).toBe(true);
    expect((await labelChoices(cook)).recipes.find((r) => r.id === plat)!.toCheck).toBe(true);
    // La durée n'est mémorisée que par un responsable HACCP.
    await expect(
      printKitchenLabel(
        cook,
        { establishmentId: est, kind: "production", recipeId: sauce, days: "4", remember: true },
        NOW,
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await printKitchenLabel(
      chef,
      { establishmentId: est, kind: "production", recipeId: sauce, days: "4", remember: true },
      NOW,
    );
    expect((await labelChoices(cook)).recipes.find((r) => r.id === sauce)!.shelfLifeDays).toBe(4);
  });

  it("produit entamé : DLC secondaire plafonnée à la DLC d'origine, traçabilité et recherche de lot alimentées", async () => {
    await saveShelfLife(A.ctx, { target: "item", id: creme, days: "3" });
    const r = await printKitchenLabel(
      cook,
      { establishmentId: est, kind: "ouverture", itemId: creme, originalDlc: "2026-12-03", supplierLot: "F-778" },
      NOW,
    );
    expect(r.dlc).toBe("2026-12-03");
    expect(r.capped).toBe(true);
    await expect(
      printKitchenLabel(
        cook,
        { establishmentId: est, kind: "ouverture", itemId: creme, originalDlc: "2026-11-30" },
        NOW,
      ),
    ).rejects.toThrow(/dépassée/);
    const traces = await listTraces(A.ctx, [est], all, { search: r.lotNumber });
    expect(traces.map((t) => [t.usage, t.dlc, t.allergens])).toEqual([["ouverture", "2026-12-03", ["lait"]]]);
    expect((await searchLot(A.ctx, [est], r.lotNumber)).labels.length).toBe(1);
    // Tour 113 : mots dans un autre ordre, au pluriel ou avec un espace en trop.
    for (const q of ["fraîche crèmes", "creme  fraiche"]) {
      expect((await tracePage(A.ctx, est, all, { search: q, size: 20 })).rows.map((t) => t.id)).toEqual([
        traces[0]!.id,
      ]);
      expect((await searchLot(A.ctx, [est], q)).labels.length).toBe(1);
      expect((await listKitchenLabels(A.ctx, est, { search: q }, NOW)).map((k) => k.id)).toContain(r.id);
    }
    // C01-305 : le lot du fournisseur, noté à l'ouverture, se retrouve aussi dans le registre de traçabilité.
    for (const q of ["F-778", "f778"])
      expect((await tracePage(A.ctx, est, all, { search: q, size: 20 })).rows.map((t) => t.id)).toEqual([
        traces[0]!.id,
      ]);
  });

  it("plat témoin : 5 jours fixes, service, pas de traçabilité ; PDF au format du rouleau", async () => {
    const t = await printKitchenLabel(
      cook,
      { establishmentId: est, kind: "temoin", recipeId: plat, service: "midi", format: "62x29", copies: 2 },
      NOW,
    );
    expect(t.dlc).toBe("2026-12-06");
    await expect(
      printKitchenLabel(cook, { establishmentId: est, kind: "temoin", recipeId: plat, days: "3" }, NOW),
    ).rejects.toThrow(/5 jours/);
    const data = await labelsForPrint(A.ctx, [t.id], { baseUrl: "https://exemple.test" });
    const pdf = await PDFDocument.load(await renderKitchenLabelsPdf(data.labels, data.format));
    expect(pdf.getPageCount()).toBe(2);
    const { width, height } = pdf.getPage(0).getSize();
    expect(Math.round((width / 72) * 25.4)).toBe(62);
    expect(Math.round((height / 72) * 25.4)).toBe(29);
    const big = await labelsForPrint(
      A.ctx,
      (await listKitchenLabels(A.ctx, est, { search: "L261201-02" }, NOW)).map((x) => x.id),
      { baseUrl: "https://exemple.test" },
    );
    const pdf2 = await PDFDocument.load(await renderKitchenLabelsPdf(big.labels, big.format));
    expect(pdf2.getPageCount()).toBe(3);
    expect(Math.round((pdf2.getPage(0).getSize().width / 72) * 25.4)).toBe(102);
  });

  it("C01-097 : annuler la ligne de traçabilité annule aussi l'étiquette de cuisine liée", async () => {
    const r = await printKitchenLabel(
      cook,
      { establishmentId: est, kind: "production", recipeId: sauce, days: "2" },
      new Date("2026-12-20T10:00:00Z"),
    );
    const [trace] = await listTraces(A.ctx, [est], all, { search: r.lotNumber });
    await cancelTrace(A.ctx, trace!.id, "Mauvais bac étiqueté");
    await expect(labelsForPrint(A.ctx, [r.id])).rejects.toThrow(/annulée/);
    const [k] = await db.select().from(kitchenLabels).where(eq(kitchenLabels.id, r.id));
    expect(k!.cancelReason).toBe("Annulée depuis la traçabilité : Mauvais bac étiqueté");
    expect(k!.cancelledBy).toBe(A.ctx.userId);
  });

  it("C01-096 : tous les produits vérifiés, plus aucun doute sur l'étiquette", async () => {
    const lines = [farine, creme, beurre, poulet];
    await db.update(purchaseItems).set({ allergensVerifiedAt: new Date() }).where(inArray(purchaseItems.id, lines));
    expect((await labelChoices(cook)).recipes.find((r) => r.id === plat)!.toCheck).toBe(false);
    await db.update(purchaseItems).set({ allergensVerifiedAt: null }).where(eq(purchaseItems.id, farine));
    // La farine n'est que dans la sauce : le doute remonte jusqu'au plat.
    expect((await labelChoices(cook)).recipes.find((r) => r.id === plat)!.toCheck).toBe(true);
    expect((await labelChoices(cook)).items.find((i) => i.id === farine)!.toCheck).toBe(true);
    expect((await labelChoices(cook)).items.find((i) => i.id === creme)!.toCheck).toBe(false);
  });

  it("annulation avec motif (étiquette et traçabilité), jamais modifiée, isolée par organisation", async () => {
    const [first] = await listKitchenLabels(A.ctx, est, { search: "L261201-04" }, NOW);
    await expect(cancelKitchenLabel(cook, first!.id, "erreur")).rejects.toThrow(PermissionDeniedError);
    await cancelKitchenLabel(A.ctx, first!.id, "Mauvais produit");
    await expect(cancelKitchenLabel(A.ctx, first!.id, "encore")).rejects.toThrow(/déjà annulée/);
    expect((await listTraces(A.ctx, [est], all, { search: "L261201-04" }))[0]!.cancelledAt).not.toBeNull();
    await expect(labelsForPrint(A.ctx, [first!.id])).rejects.toThrow(/annulée/);
    await expect(
      db.execute(sql`update kitchen_labels set dlc = '2030-01-01' where id = ${first!.id}`),
    ).rejects.toThrow();
    await expect(db.execute(sql`delete from kitchen_labels where id = ${first!.id}`)).rejects.toThrow();
    await expect(listKitchenLabels(B.ctx, est)).rejects.toThrow(PermissionDeniedError);
    await expect(labelsForPrint(B.ctx, [first!.id])).rejects.toThrow();
  });
});

describe("repas du personnel", () => {
  it("offert, au coût, prix libre ; avantage en nature au forfait moins la participation", async () => {
    await expect(
      recordStaffMeals(
        cook,
        { establishmentId: est, mealDate: "2026-12-01", employeeIds: [eva], recipeId: plat, pricing: "offert" },
        NOW,
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await savePayrollParameters(A.ctx, {
      establishmentId: est,
      effectiveFrom: "2026-01-01",
      mealValue: "4,25",
      sourceNote: "Valeur fictive de test",
    });
    const offered = await recordStaffMeals(
      chef,
      {
        establishmentId: est,
        mealDate: "2026-12-01",
        service: "midi",
        employeeIds: [eva, max],
        recipeId: plat,
        pricing: "offert",
      },
      NOW,
    );
    expect(offered.count).toBe(2);
    // Coût : 180 g × 12 €/kg = 2,16 + ¼ sauce (0,05 + 2,40 + 1,00 = 3,45 → 0,8625) = 3,0225 → 3,02 €.
    const atCost = await recordStaffMeals(
      chef,
      {
        establishmentId: est,
        mealDate: "2026-12-01",
        service: "soir",
        employeeIds: [eva],
        recipeId: plat,
        pricing: "cout",
      },
      NOW,
    );
    expect(atCost.paid.toFixed()).toBe("3.02");
    await recordStaffMeals(
      chef,
      {
        establishmentId: est,
        mealDate: "2026-12-01",
        employeeIds: [max],
        recipeId: plat,
        pricing: "prix_libre",
        amountPaid: "5,00",
      },
      NOW,
    );
    await recordStaffMeals(
      chef,
      {
        establishmentId: est,
        mealDate: "2026-12-01",
        beneficiaryName: "Stagiaire école",
        recipeId: plat,
        pricing: "offert",
      },
      NOW,
    );
    await expect(
      recordStaffMeals(
        chef,
        { establishmentId: est, mealDate: "2026-12-01", employeeIds: [max], recipeId: plat, pricing: "prix_libre" },
        NOW,
      ),
    ).rejects.toThrow(/montant/);
    await expect(
      recordStaffMeals(
        chef,
        { establishmentId: est, mealDate: "2026-12-02", employeeIds: [max], recipeId: plat, pricing: "offert" },
        NOW,
      ),
    ).rejects.toThrow(/futur/);

    const recap = await staffMealRecap(A.ctx, est, "2026-12");
    const byName = Object.fromEntries(recap.people.map((p) => [p.name, p]));
    expect(byName["Eva Exemple"]!.meals).toBe(2);
    expect(byName["Eva Exemple"]!.paid.toFixed()).toBe("3.02");
    expect(byName["Eva Exemple"]!.benefit.toFixed()).toBe("5.76"); // valeur saisie 4,25 < MG du 01/12/2026 (4,39) : 4,39 + (4,39 − 3,02)
    expect(byName["Max Fictif"]!.benefit.toFixed()).toBe("4.39"); // 4,39 + max(0 ; 4,39 − 5,00)
    expect(byName["Stagiaire école (hors équipe)"]!.benefit.toFixed()).toBe("0.00");
    expect(recap.totals.meals).toBe(5);
    expect(recap.totals.cost.toFixed()).toBe("15.10");
    expect(recap.topDishes[0]).toEqual({ name: "Volaille sauce suprême", count: 5 });
  });

  it("repas cochés sur les shifts sans aucun repas saisi : la personne est au tableau (C12-230)", async () => {
    const shift = (employeeId: string, day: string, meals: number) => ({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId,
      team: "Salle",
      date: day,
      startTime: "10:00",
      endTime: "15:00",
      meals,
      validatedAt: NOW,
      createdBy: A.ctx.userId,
    });
    const jo = (
      await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Jo", birthName: "Fictif" })
    ).id;
    const added = await db
      .insert(shifts)
      .values([shift(jo, "2026-12-01", 2), shift(jo, "2026-11-10", 1)])
      .returning({ id: shifts.id });
    const recap = await staffMealRecap(A.ctx, est, "2026-12");
    expect(recap.people.find((p) => p.employeeId === jo)).toMatchObject({ name: "Jo Fictif", meals: 0, shiftMeals: 2 });
    expect(recap.totals).toMatchObject({ meals: 5, staffMeals: 4 });
    // Aucun repas saisi en novembre : ce restaurant ne tient pas ce tableau, rien à comparer.
    expect((await staffMealRecap(A.ctx, est, "2026-11")).people).toEqual([]);
    await db.delete(shifts).where(
      inArray(
        shifts.id,
        added.map((x) => x.id),
      ),
    );
    await db.delete(schema.employees).where(eq(schema.employees.id, jo));
  });

  it("annulation tracée, choix des bénéficiaires, isolation", async () => {
    const [m] = (await staffMealRecap(A.ctx, est, "2026-12")).people;
    expect(m).toBeTruthy();
    const rows = await db.execute(sql`select id from staff_meals where beneficiary_name is not null`);
    const id = (rows.rows[0] as { id: string }).id;
    await cancelStaffMeal(chef, id, "Saisi deux fois");
    await expect(cancelStaffMeal(chef, id, "encore")).rejects.toThrow(/déjà annulé/);
    expect((await staffMealRecap(A.ctx, est, "2026-12")).totals.meals).toBe(4);
    await expect(db.execute(sql`update staff_meals set amount_paid = 0 where id = ${id}`)).rejects.toThrow();
    expect((await mealBeneficiaryChoices(chef, est, "2026-12-01")).map((p) => p.firstName).sort()).toEqual([
      "Eva",
      "Max",
    ]);
    await expect(staffMealRecap(B.ctx, est, "2026-12")).rejects.toThrow(PermissionDeniedError);
  });

  it("C01-165 : un salarié prêté par un autre restaurant est proposé le jour où il est au planning ici", async () => {
    const autre = (
      await createEstablishment(A.ctx, {
        companyId: (await createCompany(A.ctx, { legalName: "Prêt SAS" })).id,
        name: "Annexe",
      })
    ).id;
    const zoe = (
      await createEmployee(A.ctx, {
        establishmentId: autre,
        team: "Cuisine",
        firstName: "Zoé",
        birthName: "Fictive",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Commis",
          weeklyHours: "35",
          hourlyRateGross: "12",
        },
      })
    ).id;
    await db.insert(shifts).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      employeeId: zoe,
      date: "2026-12-03",
      startTime: "09:00",
      endTime: "15:00",
      team: "Cuisine",
      createdBy: A.ctx.userId,
    });
    const names = async (day: string) =>
      (await mealBeneficiaryChoices(chef, est, day)).map((p) => [p.firstName, p.working]);
    expect(await names("2026-12-03")).toEqual([
      ["Zoé", true],
      ["Eva", false],
      ["Max", false],
    ]);
    expect((await names("2026-12-04")).map(([n]) => n)).toEqual(["Eva", "Max"]);
    // C01-203 : la personne limitée à ce restaurant se voyait proposer Zoé, puis refuser son repas.
    const limite: AccessContext = { ...chef, establishmentIds: [est] };
    const repas = (mealDate: string) =>
      recordStaffMeals(
        limite,
        { establishmentId: est, mealDate, employeeIds: [zoe], recipeId: plat, pricing: "offert" },
        new Date("2026-12-05T10:00:00Z"),
      );
    expect((await repas("2026-12-03")).count).toBe(1);
    await expect(repas("2026-12-04")).rejects.toThrow(/Salarié introuvable/);
  });
});

describe("étiquettes saisies après coup et durées mémorisées (tour 16)", () => {
  const base = { establishmentId: "", kind: "ouverture" as const, preparedBy: "Max F." };
  it("une durée trop longue à mémoriser est expliquée, l'étiquette seule passe (C01-148)", async () => {
    const o = { ...base, establishmentId: est, itemId: creme, days: 75 };
    await expect(printKitchenLabel(chef, { ...o, remember: true }, NOW)).rejects.toThrow(/60 jours au plus/);
    expect((await printKitchenLabel(chef, o, NOW)).passed).toBe(false);
    await expect(
      printKitchenLabel(chef, { ...o, kind: "decongelation", days: 45, remember: true }, NOW),
    ).rejects.toThrow(/30 jours au plus/);
  });
  it("un jour passé : date dépassée signalée, aucune heure imprimée (C01-147, C01-150)", async () => {
    const r = await printKitchenLabel(
      chef,
      { ...base, establishmentId: est, productLabel: "Fond brun", day: "2026-11-26", days: 2 },
      NOW,
    );
    expect(r).toMatchObject({ dlc: "2026-11-28", passed: true });
    expect((await labelsForPrint(chef, [r.id])).labels[0]!.producedAt).toBe("26/11/2026");
  });
});

describe("préparation sans fiche technique (C01-181)", () => {
  const free = (o: object = {}) => ({
    establishmentId: est,
    kind: "production" as const,
    productLabel: "Houmous maison",
    days: "3",
    allergens: ["sesame", "inconnu"],
    ...o,
  });
  it("refuse sans nom, sans durée, sans réponse sur les allergènes ou avec deux réponses contraires", async () => {
    await expect(printKitchenLabel(cook, free({ productLabel: "" }), NOW)).rejects.toThrow(/saisissez son nom/);
    await expect(printKitchenLabel(cook, free({ days: "" }), NOW)).rejects.toThrow(/Durée de conservation/);
    await expect(printKitchenLabel(cook, free({ allergens: ["inconnu"] }), NOW)).rejects.toThrow(/Aucun des 14/);
    await expect(printKitchenLabel(cook, free({ noAllergen: true }), NOW)).rejects.toThrow(/l'un ou l'autre/);
  });
  it("s'imprime, entre dans la traçabilité, se retouche le lendemain, et sort de la liste une fois annulée", async () => {
    // « Mémoriser » n'a rien à mémoriser sans fiche : ni refus ni erreur technique.
    const r = await printKitchenLabel(cook, free({ remember: true }), NOW);
    expect(r.dlc).toBe("2026-12-04");
    const { labels } = await labelsForPrint(cook, [r.id]);
    expect(labels[0]).toMatchObject({ productLabel: "Houmous maison", allergens: ["sesame"], ingredients: [] });
    // Composition inconnue : la liste imprimée reste « à vérifier ».
    expect(allergensToCheck(labels[0]!.ingredients)).toBe(true);
    expect((await renderKitchenLabelsPdf(labels, "62x100")).byteLength).toBeGreaterThan(1000);
    const traces = await listTraces(A.ctx, [est], all);
    expect(traces.some((t) => t.lotNumber === r.lotNumber && t.productionName === "Houmous maison")).toBe(true);
    const again = await printKitchenLabel(cook, free({ productLabel: "houmous maison", days: 2 }), NOW);
    const later = new Date("2026-12-02T10:30:00Z");
    const list = await freePreparations(cook, est, later);
    expect(list.filter((x) => x.name.toLowerCase() === "houmous maison")).toHaveLength(1);
    await cancelKitchenLabel(A.ctx, again.id, "essai de test");
    await cancelKitchenLabel(A.ctx, r.id, "essai de test");
    expect((await freePreparations(cook, est, later)).some((x) => /houmous/i.test(x.name))).toBe(false);
  });
  it("aucun allergène : déclaré par l'équipe ; ni autre organisation ni nom d'une fiche existante", async () => {
    await printKitchenLabel(cook, free({ productLabel: "Glaçons", allergens: [], noAllergen: true }), NOW);
    expect(await freePreparations(cook, est, NOW)).toEqual([{ name: "Glaçons", days: 3, allergens: [] }]);
    await expect(freePreparations(B.ctx, est, NOW)).rejects.toThrow();
  });
});
