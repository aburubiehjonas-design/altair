import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { saveBudget } from "@/lib/services/finance/budget";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { addReview } from "@/lib/services/marketing/reputation";
import { addDocument } from "@/lib/services/finance/business-docs";
import { recordLoss } from "@/lib/services/purchasing/products";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import {
  ReportError,
  closingFlashPreview,
  closingMail,
  closingPdfBlocks,
  closingReport,
  closingReportPdf,
  type ClosingReport,
} from "@/lib/services/finance/closing-report";
import { addSchedule, listSchedules, runDueSchedules } from "@/lib/services/steering/reports";
import { createUser } from "@/lib/services/core/auth";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;
const D = "2026-11-25"; // mercredi
const NOW = new Date("2026-11-30T10:00:00Z");
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const section = (r: ClosingReport, code: string) => r.sections.find((s) => s.code === code);
const line = (r: ClosingReport, code: string, key: string) => section(r, code)?.lines.find((l) => l.figure.key === key);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fermeture");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Fermeture SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Comptoir" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "L'Annexe" })).id;
  const uid = A.ctx.userId,
    org = A.ctx.organizationId;

  // Ventes : jour D au format v2 (service, paiement), rien la veille, J-364 et même date N-1 en v1.
  const v2 = [
    "type_ligne;date;heure;reference;ligne;service;canal;serveur;table;categorie;produit;quantite;montant_ttc;taux_tva;montant_ht;remise_ttc;offert_ttc;couverts;mode_paiement",
    `article;${D};12:30;T-1;1;Midi;sur place;Julie;1;Cuisine;Plat;2;44,00;10;40,00;0;0;2;CB`,
    `article;${D};20:00;T-2;1;Soir;sur place;Julie;2;Cuisine;Menu;3;66,00;10;60,00;0;0;3;Espèces`,
  ].join("\n");
  expect(
    (await importSalesFile(A.ctx, { establishmentId: est, fileName: "v2.csv", content: v2, today: "2026-11-30" })).ok,
  ).toBe(true);
  expect(
    (
      await importSalesFile(A.ctx, {
        establishmentId: est,
        fileName: "n1.csv",
        content:
          "date;reference;categorie;montant_ttc;taux_tva;couverts\n2025-11-26;A1;Cuisine;55,00;10;2\n2025-11-25;A2;Cuisine;33,00;10;1",
        today: "2026-11-30",
      })
    ).ok,
  ).toBe(true);
  await saveBudget(A.ctx, {
    establishmentId: est,
    month: "2026-11",
    revenueHt: "3000",
    covers: "150",
    laborCostPct: "30",
  });

  // HACCP : un équipement suivi (2 relevés par jour), un seul relevé le jour D, non conforme.
  const [fridge] = await db
    .insert(schema.equipment)
    .values({
      organizationId: org,
      establishmentId: est,
      name: "Frigo 1",
      kind: "refrigerateur",
      tempTracked: true,
      tempMax: "4.0",
      readingsPerDay: 2,
      createdBy: uid,
      createdAt: new Date("2026-11-01T08:00:00Z"),
    })
    .returning();
  await db.insert(schema.temperatureReadings).values({
    organizationId: org,
    establishmentId: est,
    equipmentId: fridge!.id,
    temperature: "8.0",
    tempMax: "4.0",
    conform: false,
    correctiveAction: "Porte refermée",
    recordedBy: uid,
    readAt: new Date(`${D}T09:00:00Z`),
  });

  // Tâche quotidienne non faite.
  await db.insert(schema.taskDefinitions).values({
    organizationId: org,
    establishmentId: est,
    title: "Vider les poubelles",
    frequency: "daily",
    startsOn: "2026-11-01",
    dueTime: "10:00",
    createdBy: uid,
  });

  // Pointage : shift 10:00-15:00, arrivée 10:20 (Paris), pas de sortie.
  const emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lina",
      birthName: "Fictive",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12.50",
      },
    })
  ).id;
  await createShift(A.ctx, { establishmentId: est, employeeId: emp, date: D, startTime: "10:00", endTime: "15:00" });
  await db.insert(schema.clockEvents).values({
    organizationId: org,
    establishmentId: est,
    employeeId: emp,
    kind: "in",
    at: new Date(`${D}T10:20:00+01:00`),
    day: D,
    source: "manuel",
    status: "ok",
    createdBy: uid,
  });

  // Stock : produit sous son minimum, perte du jour sans coût.
  const [item] = await db
    .insert(schema.purchaseItems)
    .values({ organizationId: org, name: "Tomates", unit: "kg", category: "food" })
    .returning();
  const [inv] = await db
    .insert(schema.inventories)
    .values({ organizationId: org, establishmentId: est, countDate: "2026-11-20", createdBy: uid })
    .returning();
  await db
    .insert(schema.inventoryLines)
    .values({ organizationId: org, inventoryId: inv!.id, itemId: item!.id, quantity: "2.0000" });
  await db
    .update(schema.inventories)
    .set({ status: "validated", validatedBy: uid, validatedAt: new Date("2026-11-20T22:00:00Z") })
    .where(eq(schema.inventories.id, inv!.id));
  await db
    .insert(schema.itemStockSettings)
    .values({ organizationId: org, establishmentId: est, itemId: item!.id, minStock: "5" });
  await recordLoss(A.ctx, {
    establishmentId: est,
    itemId: item!.id,
    lossDate: D,
    quantity: "0,5",
    unit: "kg",
    reason: "casse",
  });

  // Avis, document, brouillon.
  await addReview(
    A.ctx,
    { establishmentId: est, source: "google", reviewedOn: D, rating: 2, author: "Client Test" },
    "2026-11-30",
  );
  await addReview(
    A.ctx,
    { establishmentId: est, source: "google", reviewedOn: "2026-11-10", rating: 5, author: "Autre Client" },
    "2026-11-30",
  );
  await addDocument(
    A.ctx,
    { establishmentId: est, category: "assurance", title: "Assurance multirisque", expiresOn: "2026-11-30" },
    null,
  );
  await db.insert(schema.automationDrafts).values({
    organizationId: org,
    establishmentId: est,
    ruleName: "Réassort",
    kind: "purchase_order",
    title: "Commande tomates",
    payload: {},
    preparedFor: uid,
  });
});
afterAll(async () => {
  await pool.end();
});

describe("rapport de fermeture : contenu et comparaisons", () => {
  it("ventes : valeurs, J-1 manquant, J-364, même date N-1 et objectif du jour", async () => {
    const r = await closingReport(A.ctx, est, D, NOW);
    expect(r.label).toBe("Fermeture du mercredi 25 novembre 2026");
    expect(r.days).toEqual({ day: D, j1: "2026-11-24", weekdayN1: "2025-11-26", dateN1: "2025-11-25" });
    expect(r.inProgress).toBe(false);
    const ca = line(r, "ventes", "sales.revenue_ht")!;
    expect(ca.figure.value).toBe("100.00");
    expect([ca.j1!.value, ca.j1!.status]).toEqual([null, "missing"]);
    expect(ca.j1!.warnings[0]).toMatch(/Cashpad n'est pas connecté/);
    expect(ca.weekdayN1!.value).toBe("50.00");
    expect(ca.dateN1!.value).toBe("30.00");
    expect([ca.target!.value, ca.target!.status]).toEqual(["100.00", "forecast"]);
    expect(line(r, "ventes", "sales.covers")!.figure.value).toBe("5");
    expect(line(r, "ventes", "sales.covers")!.target!.value).toBe("5");
    expect(line(r, "ventes", "sales.tickets")!.figure.value).toBe("2");
    expect(line(r, "ventes", "sales.average_ticket")!.figure.value).toBe("55.00");
    const ventes = section(r, "ventes")!;
    expect(
      ventes.tables
        .find((t) => t.title === "Ventes par service")!
        .rows.map((x) => x[0])
        .sort(),
    ).toEqual(["Midi", "Soir"]);
    expect(ventes.tables.find((t) => t.title === "Modes de paiement")!.rows.length).toBe(2);
    expect(ventes.notes.join(" ")).toMatch(/Pennylane/);
    // Pas de résultat du jour (FIN-CLOSE-003).
    expect(ventes.lines.some((l) => /résultat/i.test(l.figure.label))).toBe(false);
  });

  it("stocks, HACCP, tâches, pointage, avis, documents, brouillons", async () => {
    const r = await closingReport(A.ctx, est, D, NOW);
    expect(line(r, "stocks", "stock.low")!.figure.value).toBe("1");
    expect(line(r, "stocks", "stock.losses")!.figure.value).toBe("1");
    expect(line(r, "stocks", "stock.losses")!.j1!.value).toBe("0");
    expect(line(r, "stocks", "stock.losses_value")!.figure.value).toBeNull();
    const gap = line(r, "stocks", "stock.gap")!.figure;
    expect([gap.value, gap.status]).toEqual([null, "missing"]);
    expect(gap.warnings[0]).toMatch(/Aucun inventaire validé ce jour/);

    expect(line(r, "haccp", "haccp.readings_done")!.figure.value).toBe("1");
    expect(line(r, "haccp", "haccp.readings_expected")!.figure.value).toBe("2");
    expect(line(r, "haccp", "haccp.readings_done")!.j1!.value).toBe("0");
    expect(line(r, "haccp", "haccp.non_conformities")!.figure.value).toBe("1");
    expect(line(r, "haccp", "haccp.cleaning_due")!.figure.value).toBeNull();
    expect(line(r, "haccp", "haccp.readings_done")!.figure.warnings.join(" ")).toMatch(/K-145/);
    expect(line(r, "haccp", "haccp.readings_done")!.dateN1).toBeUndefined();

    expect(line(r, "taches", "tasks.planned")!.figure.value).toBe("1");
    expect(line(r, "taches", "tasks.late")!.figure.value).toBe("1");

    expect(line(r, "pointage", "clock.present")!.figure.value).toBe("1");
    expect(line(r, "pointage", "clock.late")!.figure.value).toBe("1");
    expect(line(r, "pointage", "clock.open")!.figure.value).toBe("1");
    expect(line(r, "pointage", "clock.planned")!.figure.value).toBe("300");
    expect(line(r, "pointage", "clock.worked")!.figure.value).toBeNull();
    expect(line(r, "pointage", "clock.planned")!.j1!.value).toBeNull();

    const op = await getOperatingResult(A.ctx, [est], { from: D, to: D });
    expect(line(r, "masse_salariale", "labour.payroll_loaded")!.figure.value).toBe(op.payrollLoaded.value);
    expect(line(r, "masse_salariale", "labour.labor_cost")!.target!.value).toBe("30.0");

    expect(line(r, "avis", "reviews.count")!.figure.value).toBe("1");
    expect(line(r, "avis", "reviews.average")!.figure.value).toBe("2.0");
    expect(line(r, "avis", "reviews.count")!.j1!.value).toBeNull();
    expect(line(r, "avis", "reviews.average90")!.figure.value).toBe("3.5");
    expect(section(r, "avis")!.tables[0]!.rows).toEqual([["Google", "2/5", "Client Test"]]);

    expect(line(r, "documents", "docs.soon")!.figure.value).toBe("1");
    expect(line(r, "brouillons", "drafts.purchase_order")!.figure.value).toBe("1");
  });

  it("donnée manquante rendue dans le PDF et l'e-mail ; PDF valide", async () => {
    const r = await closingReport(A.ctx, est, D, NOW);
    const text = JSON.stringify(closingPdfBlocks(r));
    expect(text).toContain("Donnée manquante");
    expect(text).toContain("Pennylane");
    expect(text).not.toMatch(/"Jour","J-1"[^\]]*"0,00/);
    const pdf = await closingReportPdf(r, "Fermeture");
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
    const mail = closingMail(
      r,
      "http://localhost:3000/rapports/fermeture?jour=2026-11-25",
      "Le Comptoir",
      "Rapport de fermeture",
      "joint",
    );
    expect(mail.subject).toBe("Rapport de fermeture : Fermeture du mercredi 25 novembre 2026");
    expect(mail.text).toContain("(J-1 : Donnée manquante)");
  });

  it("journée en cours provisoire ; date future refusée ; jour sans données", async () => {
    const today = await closingReport(A.ctx, est2, "2026-11-30", NOW);
    expect(today.inProgress).toBe(true);
    expect(line(today, "ventes", "sales.revenue_ht")!.figure.value).toBeNull();
    const docs = line(today, "documents", "docs.expired")!.figure;
    expect([docs.value, docs.status, docs.warnings[0]]).toEqual([
      "0",
      "provisional",
      "Journée en cours : chiffres provisoires",
    ]);
    await expect(closingReport(A.ctx, est, "2026-12-01", NOW)).rejects.toThrow(ReportError);
    await expect(closingReport(A.ctx, est, "2026-02-31", NOW)).rejects.toThrow(/invalide/);
  });

  it("HACCP : équipement et liste de contrôle créés après le jour exclus des comparaisons ; réserve K-145 visible même aujourd'hui", async () => {
    const uid = A.ctx.userId,
      org = A.ctx.organizationId;
    await db.insert(schema.equipment).values({
      organizationId: org,
      establishmentId: est2,
      name: "Frigo neuf",
      kind: "refrigerateur",
      tempTracked: true,
      tempMax: "4.0",
      readingsPerDay: 2,
      createdBy: uid,
      createdAt: new Date("2026-11-30T08:00:00Z"),
    });
    await db.insert(schema.checklistTemplates).values([
      {
        organizationId: org,
        establishmentId: est2,
        name: "Ouverture",
        items: ["Lumières"],
        createdBy: uid,
        createdAt: new Date("2026-11-01T08:00:00Z"),
      },
      {
        organizationId: org,
        establishmentId: est2,
        name: "Nouvelle liste de contrôle",
        items: ["Point"],
        createdBy: uid,
        createdAt: new Date("2026-11-30T08:00:00Z"),
      },
    ]);
    const r = await closingReport(A.ctx, est2, "2026-11-30", NOW);
    const expected = line(r, "haccp", "haccp.readings_expected")!;
    expect([expected.figure.value, expected.figure.reliability]).toEqual(["2", "high"]);
    // La veille, l'équipement n'existait pas : pas de relevés attendus inventés.
    expect([expected.j1!.value, expected.j1!.status]).toEqual([null, "missing"]);
    expect(expected.weekdayN1!.value).toBeNull();
    const missed = line(r, "haccp", "haccp.checklists_missed")!;
    expect(missed.figure.value).toBe("2");
    expect([missed.j1!.value, missed.j1!.reliability]).toEqual(["1", "medium"]);
    expect(missed.j1!.warnings.join(" ")).toMatch(/K-145/);
    expect(section(r, "haccp")!.notes.join(" ")).toMatch(/K-145/);
  });
});

describe("rapport de fermeture : droits", () => {
  it("chef : sans ventes ni euros ; lecture seule : ventes et euros, sans pointage", async () => {
    const chef = await closingReport(as("chef"), est, D, NOW);
    expect(chef.sections.map((s) => s.code)).toEqual([
      "stocks",
      "haccp",
      "taches",
      "service",
      "pointage",
      "brouillons",
    ]);
    const units = chef.sections.flatMap((s) =>
      s.lines.flatMap((l) => [l.figure, l.j1, l.target].filter(Boolean).map((f) => f!.unit)),
    );
    expect(units).not.toContain("EUR");
    expect(chef.hiddenSections).toEqual(expect.arrayContaining(["Ventes de la journée", "Masse salariale estimée"]));
    expect(line(chef, "stocks", "stock.gap")!.figure.unit).toBe("count");

    const viewer = await closingReport(as("viewer"), est, D, NOW);
    expect(viewer.sections.map((s) => s.code)).toEqual([
      "ventes",
      "stocks",
      "haccp",
      "taches",
      "service",
      "masse_salariale",
      "avis",
      "documents",
    ]);
    expect(viewer.hiddenSections).toContain("Pointage et présence");
    // K-109 (décision du porteur) : le total suit la règle du résultat estimé ; aucun montant par salarié dans le rapport.
    const op = await getOperatingResult(as("viewer"), [est], { from: D, to: D });
    expect(line(viewer, "masse_salariale", "labour.payroll_loaded")!.figure.value).toBe(op.payrollLoaded.value);
    expect(JSON.stringify(viewer)).not.toContain("Lina");
  });

  it("refus : rôle sans tableau de bord, autre organisation, établissement hors périmètre", async () => {
    await expect(closingReport(as("staff"), est, D, NOW)).rejects.toThrow(PermissionDeniedError);
    await expect(closingReport(as("cuisine"), est, D, NOW)).rejects.toThrow(PermissionDeniedError);
    await expect(closingReport(B.ctx, est, D, NOW)).rejects.toThrow(PermissionDeniedError);
    await expect(closingReport({ ...A.ctx, role: "director", establishmentIds: [est2] }, est, D, NOW)).rejects.toThrow(
      PermissionDeniedError,
    );
  });
});

describe("aperçu du Flash de fermeture", () => {
  it("reprend les agrégats traçables du rapport, sans détail par personne", async () => {
    const report = await closingReport(A.ctx, est, D, NOW);
    const preview = await closingFlashPreview(A.ctx, est, D, NOW);
    const sales = preview.sections.find((s) => s.code === "ventes")!.figures;
    const revenue = sales.find((figure) => figure.key === "sales.revenue_ttc")!;
    expect(revenue).toMatchObject({ value: "110.00", period: { from: D, to: D }, unit: "EUR" });
    expect(revenue.sources).toEqual(line(report, "ventes", "sales.revenue_ttc")!.figure.sources);
    expect(sales.map((f) => f.key)).toEqual(expect.arrayContaining(["sales.average_cover", "sales.average_ticket"]));
    expect(preview.sections.map((s) => s.code)).not.toContain("documents");
    expect(JSON.stringify(preview)).not.toMatch(/Lina|Client Test|Julie/);
    expect(preview.sections.every((s) => !("tables" in s))).toBe(true);
  });

  it("préserve les données manquantes et l'état provisoire", async () => {
    const preview = await closingFlashPreview(A.ctx, est2, "2026-11-30", NOW);
    expect(preview.inProgress).toBe(true);
    const sales = preview.sections.find((s) => s.code === "ventes")!.figures;
    expect(sales.find((figure) => figure.key === "sales.revenue_ttc")).toMatchObject({
      value: null,
      status: "missing",
    });
  });

  it("respecte les droits par module, par établissement et par organisation", async () => {
    const chef = await closingFlashPreview(as("chef"), est, D, NOW);
    expect(chef.sections.map((s) => s.code)).not.toContain("ventes");
    expect(chef.sections.flatMap((s) => s.figures.map((f) => f.unit))).not.toContain("EUR");
    await expect(closingFlashPreview(as("staff"), est, D, NOW)).rejects.toThrow(PermissionDeniedError);
    await expect(closingFlashPreview(B.ctx, est, D, NOW)).rejects.toThrow(PermissionDeniedError);
    await expect(
      closingFlashPreview({ ...A.ctx, role: "director", establishmentIds: [est2] }, est, D, NOW),
    ).rejects.toThrow(PermissionDeniedError);
  });
});

describe("rapport de fermeture : envoi programmé", () => {
  it("validation : quotidien et un établissement obligatoires ; nom par défaut", async () => {
    await expect(
      addSchedule(A.ctx, { kind: "fermeture", frequency: "daily", weekdays: [4], recipients: "a@example.com" }),
    ).rejects.toThrow(/choisissez un établissement/);
    await expect(
      addSchedule(A.ctx, { kind: "fermeture", establishmentId: est, frequency: "weekly", recipients: "a@example.com" }),
    ).rejects.toThrow(/quotidien uniquement/);
    await expect(
      db.insert(schema.reportSchedules).values({
        organizationId: A.ctx.organizationId,
        kind: "fermeture",
        frequency: "monthly",
        recipients: ["x@example.com"],
        createdBy: A.ctx.userId,
      }),
    ).rejects.toThrow();
  });

  it("veille envoyée une fois, PDF joint, notification et audit ; arrêt d'urgence, démo, droit retiré", async () => {
    const { setPaused } = await import("@/lib/services/steering/automations");
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "comptoir@example.com", senderName: "Le Comptoir", appUrl: "http://localhost:3000" },
    });
    const sc = await addSchedule(A.ctx, {
      kind: "fermeture",
      establishmentId: est,
      frequency: "daily",
      sendTime: "07:00",
      weekdays: [4],
      recipients: "direction@example.com",
    });
    expect([sc.kind, sc.name]).toEqual(["fermeture", "Rapport de fermeture"]);
    const sched = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, sc.id), eq(schema.auditLog.action, "report.schedule")));
    expect(sched[0]!.after).toMatchObject({ kind: "fermeture" });
    const mails = () =>
      db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, A.ctx.organizationId));

    await setPaused(A.ctx, true, "Test");
    await runDueSchedules("2026-11-26", null, db, { hhmm: "07:00", isoWeekday: 4 });
    expect(await mails()).toHaveLength(0);
    await setPaused(A.ctx, false, null);

    expect((await runDueSchedules("2026-11-26", null, db, { hhmm: "07:00", isoWeekday: 4 })).sent).toBe(1);
    const sent = await mails();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("Rapport de fermeture : Fermeture du mercredi 25 novembre 2026");
    expect(sent[0]!.text).toContain(`http://localhost:3000/rapports/fermeture?e=${est}&jour=2026-11-25`);
    expect(sent[0]!.attachmentId).not.toBeNull();
    const [att] = await db
      .select()
      .from(schema.emailAttachments)
      .where(eq(schema.emailAttachments.id, sent[0]!.attachmentId!));
    expect(att!.fileName).toBe("rapport-de-fermeture-2026-11-25.pdf");
    const bell = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.ctx.userId), eq(schema.notifications.kind, "rapport")));
    expect(bell.map((n) => n.href)).toEqual([`/rapports/fermeture?e=${est}&jour=2026-11-25`]);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, sc.id), eq(schema.auditLog.action, "report.sent")));
    expect(audit[0]!.after).toMatchObject({
      kind: "fermeture",
      period: { from: "2026-11-25", to: "2026-11-25" },
      attached: true,
    });
    expect((await runDueSchedules("2026-11-26", null, db, { hhmm: "09:00", isoWeekday: 4 })).sent).toBe(0);
    expect((await listSchedules(A.ctx)).find((x) => x.s.id === sc.id)!.s.lastPeriodFrom).toBe("2026-11-25");

    // Créateur qui perd le droit de programmer : rien n'est envoyé.
    await db
      .update(schema.memberships)
      .set({ role: "manager" })
      .where(
        and(eq(schema.memberships.userId, A.ctx.userId), eq(schema.memberships.organizationId, A.ctx.organizationId)),
      );
    expect(await runDueSchedules("2026-12-03", null, db, { hhmm: "07:00", isoWeekday: 4 })).toEqual({
      sent: 0,
      skipped: 1,
    });
    await db
      .update(schema.memberships)
      .set({ role: "owner" })
      .where(
        and(eq(schema.memberships.userId, A.ctx.userId), eq(schema.memberships.organizationId, A.ctx.organizationId)),
      );

    // Organisation de démonstration : jamais d'envoi.
    await db
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
    expect((await runDueSchedules("2026-12-10", null, db, { hhmm: "07:00", isoWeekday: 4 })).sent).toBe(0);
    await db
      .update(schema.organizations)
      .set({ isDemo: false })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
    expect(await mails()).toHaveLength(1);
  });

  it("restriction d'établissement relue à l'envoi", async () => {
    const restricted = await createUser({
      email: "fermeture.restreint@test.local",
      displayName: "Directrice Annexe",
      password: "MotDePasseTest-123",
    });
    const [m] = await db
      .insert(schema.memberships)
      .values({ userId: restricted, organizationId: A.org.id, role: "director", allEstablishments: false })
      .returning();
    await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: est2 });
    const ctx: AccessContext = {
      userId: restricted,
      organizationId: A.org.id,
      role: "director",
      establishmentIds: [est2],
    };
    await expect(
      addSchedule(ctx, {
        kind: "fermeture",
        establishmentId: est,
        frequency: "daily",
        weekdays: [1],
        recipients: "x@example.com",
      }),
    ).rejects.toThrow(PermissionDeniedError);

    // Isole ce test : l'envoi du jeudi (test précédent, jeudis 03/12 et 10/12 non envoyés) serait rattrapé le vendredi (K-142).
    await db
      .update(schema.reportSchedules)
      .set({ active: false })
      .where(eq(schema.reportSchedules.organizationId, A.ctx.organizationId));
    // Envoi programmé sur son établissement (le vendredi), puis accès retiré : le run suivant n'envoie rien.
    const mails = async () =>
      (await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, A.ctx.organizationId)))
        .length;
    await addSchedule(ctx, {
      kind: "fermeture",
      establishmentId: est2,
      frequency: "daily",
      sendTime: "07:00",
      weekdays: [5],
      recipients: "annexe@example.com",
    });
    const before = await mails();
    expect(await runDueSchedules("2026-12-04", null, db, { hhmm: "07:00", isoWeekday: 5 })).toEqual({
      sent: 1,
      skipped: 0,
    });
    expect(await mails()).toBe(before + 1);
    await db
      .update(schema.membershipEstablishments)
      .set({ establishmentId: est })
      .where(eq(schema.membershipEstablishments.membershipId, m!.id));
    expect(await runDueSchedules("2026-12-11", null, db, { hhmm: "07:00", isoWeekday: 5 })).toEqual({
      sent: 0,
      skipped: 1,
    });
    expect(await mails()).toBe(before + 1);
  });
});
