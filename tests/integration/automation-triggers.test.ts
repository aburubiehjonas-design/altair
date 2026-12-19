import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { D } from "@/lib/finance";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, setWeekPublished, validateShift } from "@/lib/services/team/planning";
import { addManualEvent } from "@/lib/services/team/clock";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createInvoice, createSupplier } from "@/lib/services/purchasing/purchases";
import { createInventory, listItems, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { setProductMapping } from "@/lib/services/purchasing/sales-recipes";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { saveBudget } from "@/lib/services/finance/budget";
import { savePayrollParameters } from "@/lib/services/team/payroll-cost";
import { createRule, previewRule, runAutomations } from "@/lib/services/steering/automations";
import type { Role } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, eva: string, max: string, managerId: string, chefId: string, viewerId: string;
const org = () => A.ctx.organizationId;
const t = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+01:00`);
const bell = (userId: string, kind?: string) =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.kind, "automatisation")))
    .then((rows) => (kind ? rows.filter((r) => r.body?.startsWith(kind)) : rows));
async function member(name: string, role: Role) {
  const userId = await createUser({ email: `${name}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: org(), role });
  return userId;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Declencheurs");
  const co = await createCompany(A.ctx, { legalName: "Déclencheurs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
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
  managerId = await member("gerant-declencheurs", "manager");
  chefId = await member("chef-declencheurs", "chef");
  viewerId = await member("lecture-declencheurs", "viewer");
});
afterAll(async () => {
  await pool.end();
});

describe("déclencheurs de pointage (une fois par salarié et par journée)", () => {
  const DAY = "2026-11-23",
    NEXT = "2026-11-24";
  beforeAll(async () => {
    // Eva : shift 11:00-15:00, arrivée 11:25 (retard 25 min), départ 17:00 (heures au-delà du planning : 2 h - 25 min).
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: DAY,
      startTime: "11:00",
      endTime: "15:00",
    });
    await addManualEvent(A.ctx, { employeeId: eva, kind: "in", day: DAY, time: "11:25", reason: "Saisie de test" });
    await addManualEvent(A.ctx, { employeeId: eva, kind: "out", day: DAY, time: "17:00", reason: "Saisie de test" });
    // Max : shift 10:00-14:00, arrivé 10:08 (sous le seuil de 15 min), départ non pointé.
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: max,
      date: DAY,
      startTime: "10:00",
      endTime: "14:00",
    });
    await addManualEvent(A.ctx, { employeeId: max, kind: "in", day: DAY, time: "10:08", reason: "Saisie de test" });
  });

  it("retard au-delà du seuil de la règle, le jour même ; une seule fois", async () => {
    await createRule(A.ctx, {
      name: "Retards",
      trigger: "retard",
      params: { minutes: "15" },
      recipientIds: [A.ctx.userId, managerId, viewerId],
    });
    const r = await runAutomations(org(), DAY, 12, db, t(DAY, "12:00"));
    expect(r.notified).toBe(2); // propriétaire et gérant ; la lecture seule n'a pas « clock.view »
    const mine = await bell(managerId, "Retards");
    expect(mine.map((n) => n.title)).toEqual(["Eva Exemple : arrivée 25 min après le shift prévu"]);
    expect(mine[0]!.href).toBe(`/pointeuse?e=${est}&d=${DAY}`);
    expect(await bell(viewerId)).toHaveLength(0);
    expect((await runAutomations(org(), DAY, 13, db, t(DAY, "13:00"))).notified).toBe(0);
    expect((await runAutomations(org(), NEXT, 9, db, t(NEXT, "09:00"))).notified).toBe(0); // journée suivante : rien de nouveau
  });

  it("départ non pointé : après la fin prévue + délai, puis jamais deux fois (même le lendemain)", async () => {
    await createRule(A.ctx, {
      name: "Départs",
      trigger: "sortie_manquante",
      params: { minutes: "60" },
      recipientIds: [managerId],
    });
    expect((await runAutomations(org(), DAY, 14, db, t(DAY, "14:30"))).notified).toBe(0); // fin prévue 14:00 + 60 min pas encore passée
    expect((await runAutomations(org(), DAY, 15, db, t(DAY, "15:30"))).notified).toBe(1);
    expect((await bell(managerId, "Départs")).map((n) => n.title)).toEqual(["Max Fictif : départ non pointé"]);
    expect((await runAutomations(org(), NEXT, 9, db, t(NEXT, "09:00"))).notified).toBe(0);
  });

  it("heures au-delà du planning : la veille, journée close", async () => {
    await createRule(A.ctx, {
      name: "Heures",
      trigger: "heures_sup",
      params: { minutes: "30" },
      recipientIds: [managerId, chefId],
    });
    expect((await runAutomations(org(), DAY, 18, db, t(DAY, "18:00"))).notified).toBe(0); // la journée en cours n'est pas comptée
    const r = await runAutomations(org(), NEXT, 9, db, t(NEXT, "09:00"));
    expect(r.notified).toBe(2); // gérant et chef (clock.view)
    const titles = (await bell(chefId, "Heures")).map((n) => n.title);
    expect(titles).toEqual(["Eva Exemple : 1 h 35 au-delà du planning"]); // 5 h 35 pointées, 4 h prévues ; Max : période ouverte, non compté
    expect((await runAutomations(org(), NEXT, 10, db, t(NEXT, "10:00"))).notified).toBe(0);
    expect((await runAutomations(org(), "2026-11-25", 9, db, t("2026-11-25", "09:00"))).notified).toBe(0);
  });
});

describe("pointage : e-mail sans nom (K-139)", () => {
  it("l'e-mail dit seulement « N pointage(s) à vérifier » et le lien ; la cloche nomme le salarié", async () => {
    const { seal } = await import("@/lib/auth/secret-box");
    const DAY = "2026-11-26";
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: DAY,
      startTime: "11:00",
      endTime: "15:00",
    });
    await addManualEvent(A.ctx, { employeeId: eva, kind: "in", day: DAY, time: "11:40", reason: "Saisie de test" });
    await db.insert(schema.integrationConnections).values({
      organizationId: org(),
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "brasserie@example.com", senderName: "Brasserie", appUrl: "http://localhost:3000" },
    });
    await createRule(A.ctx, {
      name: "Retards par e-mail",
      trigger: "retard",
      byEmail: true,
      recipientIds: [managerId],
    });
    const r = await runAutomations(org(), DAY, 12, db, t(DAY, "12:00"));
    expect(r.emailed).toBe(1);
    const [m] = await db
      .select()
      .from(schema.emailOutbox)
      .where(and(eq(schema.emailOutbox.organizationId, org()), eq(schema.emailOutbox.kind, "automatisation")));
    expect(m!.subject).toBe("Retards par e-mail : 1 pointage(s) à vérifier");
    // Le lien ouvre la journée concernée (date seulement, aucun nom).
    expect(m!.text).toContain(`http://localhost:3000/pointeuse?e=${est}&d=${DAY}`);
    expect(m!.text).not.toMatch(/Eva|Exemple/);
    expect((await bell(managerId, "Retards par e-mail")).map((n) => n.title)).toEqual([
      "Eva Exemple : arrivée 40 min après le shift prévu",
    ]);
    await db.delete(schema.integrationConnections).where(eq(schema.integrationConnections.organizationId, org()));
  });
});

describe("déclencheurs financiers", () => {
  const TODAY = "2026-11-29",
    NOW = t("2026-11-29", "10:00");
  beforeAll(async () => {
    const s1 = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: "2026-11-02",
      startTime: "10:00",
      endTime: "17:00",
    });
    await validateShift(A.ctx, s1.id, {});
    await setWeekPublished(A.ctx, est, "2026-11-02", true);
    await savePayrollParameters(A.ctx, {
      establishmentId: est,
      effectiveFrom: "2026-01-01",
      employerChargePct: "42",
      sourceNote: "Taux fictif",
    });
    const csv = [
      "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement",
      "2026-11-02;T1;Cuisine;1100,00;10;;20;CB",
    ].join("\n");
    expect(
      (await importSalesFile(A.ctx, { establishmentId: est, fileName: "nov.csv", content: csv, today: TODAY })).ok,
    ).toBe(true);
  });

  it("masse salariale au-delà du seuil de la règle (estimation, pas la paie)", async () => {
    const r = await getOperatingResult(A.ctx, [est], { from: "2026-11-01", to: TODAY });
    expect(r.laborCostRatio.value).not.toBeNull();
    const ratio = new D(r.laborCostRatio.value!);
    const below = ratio.minus(1).toDecimalPlaces(2, D.ROUND_DOWN).toFixed(),
      above = ratio.plus(1).toDecimalPlaces(2, D.ROUND_UP).toFixed();
    const hi = await createRule(A.ctx, {
      name: "Masse haute",
      trigger: "masse_salariale",
      params: { thresholdPct: above },
      recipientIds: [managerId],
    });
    const lo = await createRule(A.ctx, {
      name: "Masse",
      trigger: "masse_salariale",
      params: { thresholdPct: below.replace(".", ",") },
      recipientIds: [managerId, chefId],
    });
    expect(lo.params).toEqual({ thresholdPct: new D(below).toFixed() });
    expect((await previewRule(A.ctx, hi.id, TODAY, undefined, NOW))[0]!.items).toHaveLength(0);
    const res = await runAutomations(org(), TODAY, 10, db, NOW);
    expect(res.notified).toBe(1); // gérant (finance.view) ; le chef n'a pas accès aux finances
    const n = await bell(managerId, "Masse ·");
    expect(n).toHaveLength(1);
    expect(n[0]!.title).toMatch(/masse salariale .* % du CA \(seuil de la règle/);
    expect(n[0]!.body).toContain("estimation, pas la paie");
    expect(await bell(chefId, "Masse")).toHaveLength(0);
  });

  it("food cost : sans objectif, rien n'est signalé (« Donnée manquante » dans l'aperçu) ; avec l'objectif du budget, signalé", async () => {
    const rule = await createRule(A.ctx, { name: "Coût nourriture", trigger: "food_cost", recipientIds: [managerId] });
    const p = await previewRule(A.ctx, rule.id, TODAY, undefined, NOW);
    expect(p[0]!.items).toHaveLength(0);
    expect(p[0]!.notes!.join(" ")).toMatch(/objectif coût nourriture non défini : Donnée manquante/);
    expect((await runAutomations(org(), TODAY, 11, db, NOW)).notified).toBe(0);
    // Achats de matières du mois : le food cost du mois devient calculable.
    const sup = (await createSupplier(A.ctx, { name: "Primeur" })).id;
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "P1",
      invoiceDate: "2026-11-03",
      lines: [
        {
          label: "Légumes",
          category: "food",
          quantity: "1",
          unit: "kg",
          unitPriceHt: "400",
          vatRate: "5,5",
          trackPrice: false,
        },
      ],
    });
    const r = await getOperatingResult(A.ctx, [est], { from: "2026-11-01", to: TODAY });
    expect(r.foodCostRatio.value).not.toBeNull();
    await saveBudget(A.ctx, { establishmentId: est, month: "2026-11", foodCostPct: "10" });
    expect((await runAutomations(org(), TODAY, 12, db, NOW)).notified).toBe(1);
    expect((await bell(managerId, "Coût nourriture"))[0]!.title).toMatch(/coût nourriture .* % \(objectif 10 %\)/);
    expect((await runAutomations(org(), TODAY, 13, db, NOW)).notified).toBe(0); // une fois par jour
  });

  it("écart de stock inexpliqué au-delà du montant de la règle, signalé une seule fois, « estimation de gestion »", async () => {
    const sup = (await createSupplier(A.ctx, { name: "Minoterie" })).id;
    const line = (label: string, price: string, quantity: string) => ({
      label,
      category: "food" as const,
      quantity,
      unit: "kg" as const,
      unitPriceHt: price,
      vatRate: "5,5",
      trackPrice: true,
    });
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "M1",
      invoiceDate: "2026-10-28",
      lines: [line("Farine", "1.20", "25")],
    });
    const farine = (await listItems(A.ctx)).find((i) => i.name === "Farine")!.id;
    const sable = (
      await saveRecipe(A.ctx, null, {
        name: "Sablé",
        course: "dessert",
        portions: "10",
        sellingPriceTtc: "2,20",
        lines: [{ itemId: farine, quantity: "500", unit: "g" }],
      })
    ).id;
    await setProductMapping(A.ctx, { label: "Sablé", recipeId: sable, portionsPerSale: "1" });
    const i1 = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-10-31" })).id;
    await saveInventoryCounts(A.ctx, i1, [{ itemId: farine, quantity: "20" }]);
    await validateInventory(A.ctx, i1);
    const sales =
      "type_ligne;date;heure;reference;ligne;produit;quantite;montant_ttc;taux_tva\narticle;2026-11-05;12:00;S-1;1;Sablé;20;44,00;10\n";
    expect(
      (
        await importSalesFile(A.ctx, {
          establishmentId: est,
          fileName: "sables.csv",
          content: sales,
          today: TODAY,
          format: "v2",
        })
      ).ok,
    ).toBe(true);
    const i2 = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-15" })).id;
    await saveInventoryCounts(A.ctx, i2, [{ itemId: farine, quantity: "5" }]); // réel 15 kg, théorique 1 kg : 14 kg × 1,20 € = 16,80 € inexpliqués
    await validateInventory(A.ctx, i2);
    const big = await createRule(A.ctx, {
      name: "Écart gros",
      trigger: "ecart_stock",
      params: { minAmountEur: "100" },
      recipientIds: [managerId],
    });
    expect((await previewRule(A.ctx, big.id, TODAY, undefined, NOW))[0]!.items).toHaveLength(0);
    await createRule(A.ctx, {
      name: "Écart",
      trigger: "ecart_stock",
      params: { minAmountEur: "10" },
      recipientIds: [managerId, viewerId],
    });
    const r = await runAutomations(org(), TODAY, 14, db, NOW);
    expect(r.notified).toBe(2); // gérant et lecture seule (stock.view)
    const n = (await bell(managerId, "Écart ·"))[0]!;
    expect(n.title).toMatch(/^Brasserie : écart de stock inexpliqué 16,80\s€ HT$/);
    expect(n.body).toContain("estimation de gestion");
    expect(n.href).toBe(`/stocks/ecarts?e=${est}&debut=${i1}&fin=${i2}`);
    await runAutomations(org(), "2026-11-30", 9, db, t("2026-11-30", "09:00"));
    expect(await bell(managerId, "Écart ·")).toHaveLength(1); // même inventaire de clôture : jamais deux fois (les situations qui durent, elles, reviennent)
  });
});
