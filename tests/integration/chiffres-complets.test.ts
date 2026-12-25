/**
 * Chiffres complets (20/12/2026) : plats vendus reliés à la fiche du même nom en un clic (lot A), coefficient de charges et
 * salaires des mois finis tirés de la balance du comptable (lot C). Données fictives uniquement.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { Money } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { importSalesFile } from "@/lib/services/finance/sales";
import { listItems } from "@/lib/services/purchasing/stock";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { applyNameLinks, listProductMappings, nameLinkProposals } from "@/lib/services/purchasing/sales-recipes";
import { savePayrollParameters, syncChargeRateFromBooks } from "@/lib/services/team/payroll-cost";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, tarte: string;
const NOV = { from: "2026-11-01", to: "2026-11-30" };
const BOOKS = {
  "2026-09": { wages: "20000.00", social: "8000.00", total: "28000.00" },
  "2026-10": { wages: "21000.00", social: "8500.00", total: "29500.00" },
  "2026-11": { wages: "22000.00", social: "8800.00", total: "30800.00" },
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("ChiffresComplets");
  const co = await createCompany(A.ctx, { legalName: "Chiffres Exemple SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Exemple Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Exemple Lyon" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Minoterie exemple" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "F1",
    invoiceDate: "2026-10-28",
    lines: [
      {
        label: "Farine",
        category: "food",
        quantity: "25",
        unit: "kg",
        unitPriceHt: "1.20",
        vatRate: "5,5",
        trackPrice: true,
      },
    ],
  });
  const farine = (await listItems(A.ctx)).find((i) => i.name === "Farine")!.id;
  tarte = (
    await saveRecipe(A.ctx, null, {
      name: "Tarte aux pommes",
      course: "dessert",
      portions: "1",
      lines: [{ itemId: farine, quantity: "100", unit: "g" }],
    })
  ).id;
  const r = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "v.csv",
    content:
      [
        "type_ligne;date;heure;reference;ligne;produit;quantite;montant_ttc;taux_tva",
        "article;2026-11-02;12:00;T-1;1;TARTE AUX POMMES;10;66,00;10",
        "article;2026-11-02;12:00;T-1;2;Café;5;10,00;10",
      ].join("\n") + "\n",
    today: "2026-11-29",
    format: "v2",
  });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  await db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    provider: "pennylane",
    status: "connected",
    secretEnc: "jeton-fictif-chiffre",
    publicConfig: { companyId: "pl-fictif-paie", booksPayroll: BOOKS },
  });
});
afterAll(() => pool.end());

describe("Lot A : liaison par le nom", () => {
  it("propose le plat qui porte le nom d'une fiche, et seulement lui", async () => {
    const p = await nameLinkProposals(A.ctx, [est], NOV);
    expect(p.map((x) => [x.label, x.recipeId])).toEqual([["TARTE AUX POMMES", tarte]]);
  });
  it("un clic relie, avec audit, et la proposition disparaît", async () => {
    expect(await applyNameLinks(A.ctx, [est], NOV)).toEqual({ linked: 1 });
    const maps = await listProductMappings(A.ctx);
    expect(maps.map((m) => m.recipeId)).toContain(tarte);
    expect(await nameLinkProposals(A.ctx, [est], NOV)).toEqual([]);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "sales.product_recipe.set"),
        ),
      );
    expect(audit.length).toBe(1);
  });
});

describe("Lot C : salaires du comptable", () => {
  it("un mois fini passé par le comptable donne la masse salariale du mois", async () => {
    const r = await getOperatingResult(A.ctx, [est], NOV);
    const payroll = r.chargesByCategory.find((c) => c.category === "payroll");
    expect(payroll && Money.of(payroll.amountHt).equals(Money.of("30800"))).toBe(true);
    expect(r.operatingResult.warnings.join(" ")).toContain("comptes 64");
  });
  it("société à plusieurs restaurants avec du personnel : ses salaires ne vont pas à un seul (C19-077)", async () => {
    const e = await createEmployee(A.ctx, {
      establishmentId: est2,
      team: "Salle",
      firstName: "Lou",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Commis", weeklyHours: "35", hourlyRateGross: "12" },
    });
    const r = await getOperatingResult(A.ctx, [est], NOV);
    expect(r.chargesByCategory.find((c) => c.category === "payroll")).toBeUndefined();
    expect(r.operatingResult.warnings.join(" ")).toContain("couvrent plusieurs restaurants");
    // L'autre restaurant a son propre Pennylane : les comptes redeviennent ceux d'un seul.
    const [own] = await db
      .insert(schema.integrationConnections)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est2,
        provider: "pennylane",
        status: "connected",
        secretEnc: "autre-jeton-fictif",
        publicConfig: { companyId: "pl-fictif-lyon" },
      })
      .returning();
    const again = await getOperatingResult(A.ctx, [est], NOV);
    expect(again.chargesByCategory.some((c) => c.category === "payroll")).toBe(true);
    await db.delete(schema.integrationConnections).where(eq(schema.integrationConnections.id, own!.id));
    await db.delete(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, e.id));
    await db.delete(schema.employees).where(eq(schema.employees.id, e.id));
  });
  it("coefficient calculé et enregistré une seule fois, avec audit", async () => {
    const P = schema.payrollParameters;
    expect(await syncChargeRateFromBooks(A.ctx.organizationId, est, BOOKS, { userId: null }, "2026-12-20")).toEqual({
      saved: "40.16",
      reason: null,
    });
    expect(await syncChargeRateFromBooks(A.ctx.organizationId, est, BOOKS, { userId: null }, "2026-12-20")).toEqual({
      saved: null,
      reason: null,
    });
    const v = await db.select().from(P).where(eq(P.establishmentId, est));
    expect(v.map((x) => [x.effectiveFrom, x.employerChargePct])).toEqual([["2000-01-01", "40.16"]]);
    expect(v[0]!.sourceNote).toContain("Calculé par ALTAIR depuis Pennylane");
  });
  it("un coefficient saisi par le restaurant n'est jamais remplacé", async () => {
    await savePayrollParameters(A.ctx, { establishmentId: est2, effectiveFrom: "2026-01-01", employerChargePct: "42" });
    const r = await syncChargeRateFromBooks(A.ctx.organizationId, est2, BOOKS, { userId: A.ctx.userId }, "2026-12-20");
    expect(r.saved).toBeNull();
    const v = await db
      .select()
      .from(schema.payrollParameters)
      .where(eq(schema.payrollParameters.establishmentId, est2));
    expect(v.map((x) => x.employerChargePct)).toEqual(["42.00"]);
  });
});
