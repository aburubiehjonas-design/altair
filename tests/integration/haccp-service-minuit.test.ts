/**
 * Audit 360° HACCP (C01) : service après minuit, contrôle refait après un écart, écarts clos quand l'enregistrement
 * d'origine est annulé ou corrigé, lots de réception corrigés, produits entamés après une fermeture.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelReading, listReadings, recordTemperatures, todayRound } from "@/lib/services/haccp/haccp-temperatures";
import { cancelReceptionControl, createReceptionControl } from "@/lib/services/haccp/haccp-livraisons";
import { listReceptionControls } from "@/lib/services/haccp/haccp-livraisons-lecture";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { registerCompleteness } from "@/lib/services/haccp/haccp-completeness";
import { closeForCancelledSourceTx } from "@/lib/services/haccp/haccp-corrective";
import { openOnDay } from "@/lib/services/haccp/haccp-jours-ouverts";
import { runHaccpAutomation } from "@/lib/services/haccp/haccp-corrective-auto";
import { haccpDailyGrid } from "@/lib/services/haccp/haccp-daily";
import { haccpGroupBoard } from "@/lib/services/haccp/haccp-group";
import { haccpNow, saveClosedWeekdays } from "@/lib/services/haccp/haccp-now";
import { haccpPeriodSummary } from "@/lib/services/haccp/haccp-period-summary";
import { openedProductsWatch } from "@/lib/services/haccp/haccp-opened";
import { cancelOilCheck, recordOilCheck } from "@/lib/services/haccp/haccp-huiles";
import { cleaningPlan, saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { listChecklistTemplates, saveChecklistTemplate } from "@/lib/services/haccp/haccp-listes-controle";
import { recordCleaning } from "@/lib/services/haccp/haccp-nettoyage-releves";
import {
  cancelProductTemperature,
  finishProductTemperature,
  startProductTemperature,
} from "@/lib/services/haccp/haccp-trace-temperatures";
import { recordTrace } from "@/lib/services/haccp/haccp-trace";
import { cancelLabVisit, recordLabVisit, setLabResult } from "@/lib/services/haccp/lab-sampling";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string, sols: string, plans: string, fermeture: string, friteuse: string;
const CA = schema.haccpCorrectiveActions;
// Décembre 2026 : Paris = UTC + 1. Lundi 14, mardi 15.
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+01:00`);
const action = async (source: string, sourceId: string) =>
  (
    await db
      .select()
      .from(CA)
      .where(and(eq(CA.source, source), eq(CA.sourceId, sourceId)))
  )[0];
const openOf = (source: string) =>
  db
    .select()
    .from(CA)
    .where(and(eq(CA.source, source), isNull(CA.closedAt)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Minuit");
  const co = await createCompany(A.ctx, { legalName: "Minuit SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie de nuit" })).id;
  const eq0 = { establishmentId: est, readingsPerDay: 2 };
  frigo = (
    await saveEquipment(A.ctx, null, { ...eq0, name: "Frigo", kind: "refrigerateur", tempMin: "0", tempMax: "4" })
  ).id;
  friteuse = (await saveEquipment(A.ctx, null, { ...eq0, name: "Friteuse", kind: "friteuse", tempTracked: false })).id;
  const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
  sols = (await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Sols", frequency: "jour", dueBy: "23:30" })).id;
  plans = (await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Plans", frequency: "service" })).id;
  fermeture = (
    await saveChecklistTemplate(A.ctx, null, {
      establishmentId: est,
      name: "Fermeture",
      items: ["Gaz"],
      dueBy: "00:30",
    })
  ).id;
  // Réglages anciens de plusieurs jours : la détection automatique les juge.
  for (const t of ["equipment", "cleaning_tasks", "checklist_templates"])
    await db.execute(sql`update ${sql.raw(t)} set created_at = '2026-12-01T10:00:00Z'`);
});
afterAll(async () => {
  await pool.end();
});

describe("C01-001 : service qui finit après minuit", () => {
  it("fermeture faite à 0 h 40 : comptée pour la veille partout, à refaire le soir suivant", async () => {
    await recordCleaning(A.ctx, { establishmentId: est, taskIds: [plans] }, db, {}, at("2026-12-14", "15:00"));
    // À 0 h 20, l'écran montre encore la fermeture de lundi, en retard sur 23 h 30 mais pas sur 0 h 30.
    const before = await haccpNow(A.ctx, est, at("2026-12-15", "00:20"));
    expect(before.nowHHMM).toBe("24:20");
    expect(before.tasks.find((t) => t.cleaningTaskId === sols)?.state).toBe("en_retard");
    expect(before.tasks.find((t) => t.kind === "liste")?.state).toBe("maintenant");

    // Passage du planificateur juste après minuit : personne n'est accusé d'un oubli pendant qu'il nettoie.
    await runHaccpAutomation(at("2026-12-15", "00:10"));
    expect((await openOf("nettoyage_manquant")).filter((a) => a.dedupKey?.endsWith("2026-12-14"))).toHaveLength(0);

    await recordCleaning(A.ctx, { establishmentId: est, taskIds: [sols] }, db, {}, at("2026-12-15", "00:40"));
    await db.insert(schema.checklistRuns).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      templateId: fermeture,
      templateName: "Fermeture",
      doneAt: at("2026-12-15", "00:42"),
      answers: [{ label: "Gaz", answer: "oui" }],
      yesCount: 1,
      noCount: 0,
      naCount: 0,
      recordedBy: A.userId,
    } as never);
    const after = await haccpNow(A.ctx, est, at("2026-12-15", "00:45"));
    expect(after.tasks.some((t) => t.cleaningTaskId === sols || t.kind === "liste")).toBe(false);

    // Mardi : le poste est de nouveau à faire, et validable.
    const tuesday = at("2026-12-15", "23:00");
    const plan = (await cleaningPlan(A.ctx, est, { now: tuesday })).flatMap((z) => z.tasks);
    expect(plan.find((t) => t.id === sols)).toMatchObject({ due: true, doneToday: 0 });
    expect(await recordCleaning(A.ctx, { establishmentId: est, taskIds: [sols] }, db, {}, tuesday)).toBe(1);

    // Mercredi matin : lundi et mardi sont complets pour les sols.
    await runHaccpAutomation(at("2026-12-15", "09:00"));
    const missing = (await openOf("nettoyage_manquant")).filter((a) => a.dedupKey?.endsWith("2026-12-14"));
    expect(missing).toHaveLength(0);
    const grid = await haccpDailyGrid(A.ctx, est, { days: 2, now: at("2026-12-16", "09:00") });
    const day14 = await haccpDailyGrid(A.ctx, est, { days: 1, endDay: "2026-12-14", now: at("2026-12-16", "09:00") });
    expect(grid.days.at(-1)?.day).toBe("2026-12-16");
    expect(day14.rows.find((r) => r.module === "nettoyage")!.cells[0]).toEqual({ done: 2, expected: 2 });
    const c = await registerCompleteness(
      A.ctx,
      est,
      { from: "2026-12-14", to: "2026-12-14" },
      at("2026-12-16", "09:00"),
    );
    expect(c.cleaning).toMatchObject({ expected: 2, done: 2, missing: 0 });
    expect((await listChecklistTemplates(A.ctx, est, { now: tuesday }))[0]!.doneToday).toBe(0);
  });

  it("jour fermé au planning : la fermeture de la veille cochée après minuit ne le rouvre pas", async () => {
    await db.insert(schema.shifts).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      date: "2026-12-07",
      team: "salle",
      startTime: "17:00",
      endTime: "01:00",
      createdBy: A.userId,
    } as typeof schema.shifts.$inferInsert);
    await recordCleaning(A.ctx, { establishmentId: est, taskIds: [sols] }, db, {}, at("2026-12-08", "00:30"));
    expect(await openOnDay(db, est, "2026-12-07")).toBe(true);
    expect(await openOnDay(db, est, "2026-12-08")).toBe(false);
    // « Après chaque service » : passage du soir attendu aussi dans le dossier, comme dans l'action automatique.
    await recordCleaning(A.ctx, { establishmentId: est, taskIds: [plans] }, db, {}, at("2026-12-07", "15:00"));
    const c = await registerCompleteness(
      A.ctx,
      est,
      { from: "2026-12-07", to: "2026-12-07" },
      at("2026-12-09", "09:00"),
    );
    expect(c.incompleteDays[0]!.details).toContain("nettoyage Cuisine › Plans (soir)");
  });
});

describe("Journée HACCP jusqu'à 4 h du matin (Jonas, 23/12/2026)", () => {
  it("0 h 30 et 3 h 59 comptent pour la veille, 4 h pour le jour même, partout pareil", async () => {
    const releve = async (hhmm: string, temperature: string) =>
      recordTemperatures(
        A.ctx,
        {
          establishmentId: est,
          entries: [{ equipmentId: frigo, temperature, clientRef: crypto.randomUUID() }],
          offline: { readAt: at("2026-12-11", hhmm).toISOString() },
        },
        db,
        at("2026-12-11", hhmm),
      );
    await releve("00:30", "1.1");
    await releve("03:59", "1.2");
    await releve("04:00", "1.3");
    const temps = async (day: string) =>
      (await listReadings(A.ctx, [est], { from: day, to: day })).map((x) => Number(x.reading.temperature)).sort();
    expect(await temps("2026-12-10")).toEqual([1.1, 1.2]);
    expect(await temps("2026-12-11")).toEqual([1.3]);
    // La tournée de l'écran bascule à 4 h, pas à minuit.
    const count = async (hhmm: string) => (await todayRound(A.ctx, est, at("2026-12-11", hhmm)))[0]!.todayCount;
    expect(await count("03:59")).toBe(2);
    expect(await count("04:00")).toBe(1);
    // Synthèse du contrôleur et jours complets : mêmes jours que le registre.
    const jour = { from: "2026-12-10", to: "2026-12-10" };
    const total = (await haccpPeriodSummary(A.ctx.organizationId, est, jour)).counts[0]!;
    expect(total).toMatchObject({ label: "Relevés de température", total: 2 });
    const c = await registerCompleteness(A.ctx, est, jour, at("2026-12-13", "09:00"));
    expect(c.temperatures).toMatchObject({ expected: 2, done: 2, missing: 0 });
    // Une réception saisie à 0 h 30 suit la même journée que le reste.
    const [rc] = await db
      .insert(schema.receptionControls)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        supplierName: "Primeur",
        decision: "accepte",
        conform: true,
        receivedAt: at("2026-12-11", "00:30"),
        recordedBy: A.userId,
      } as never)
      .returning();
    const recu = async (day: string) => (await listReceptionControls(A.ctx, [est], { from: day, to: day })).length;
    expect([await recu("2026-12-10"), await recu("2026-12-11")]).toEqual([1, 0]);
    const grid = await haccpDailyGrid(A.ctx, est, { days: 1, endDay: "2026-12-10", now: at("2026-12-13", "09:00") });
    expect(grid.rows.find((r) => r.module === "receptions")!.cells[0]!.done).toBe(1);
    await cancelReceptionControl(A.ctx, rc!.id, "essai");
    // Le contrôle automatique de la veille attend 4 h : à 3 h 30, l'équipe peut encore finir.
    const oublis = async () =>
      (await openOf("nettoyage_manquant")).filter((a) => a.dedupKey?.endsWith("2026-12-10")).length;
    await saveClosedWeekdays(A.ctx, est, []);
    await runHaccpAutomation(at("2026-12-11", "03:59"));
    expect(await oublis()).toBe(0);
    await runHaccpAutomation(at("2026-12-11", "04:00"));
    expect(await oublis()).toBe(1);
    await saveClosedWeekdays(A.ctx, est, null);
  });
});

describe("C01-002 : un contrôle refait après un écart n'est pas la tournée suivante", () => {
  it("écart à 11 h, refait à 11 h 30 : la tournée du soir reste attendue", async () => {
    const day = "2026-12-14";
    const read = async (hhmm: string, temperature: string) => {
      await recordTemperatures(
        A.ctx,
        {
          establishmentId: est,
          entries: [
            {
              equipmentId: frigo,
              temperature,
              correctiveAction: "Porte refermée, contrôle refait",
              clientRef: crypto.randomUUID(),
            },
          ],
          offline: { readAt: at(day, hhmm).toISOString() },
        },
        db,
        at(day, hhmm),
      );
    };
    await read("11:00", "9");
    await read("11:30", "3");
    const now = at(day, "20:00");
    const r = (await todayRound(A.ctx, est, now)).find((x) => x.equipment.id === frigo)!;
    expect([r.todayCount, r.expected]).toEqual([1, 2]);
    expect((await haccpNow(A.ctx, est, now)).tasks.some((t) => t.key === "releve:19:00")).toBe(true);
    expect((await haccpGroupBoard(A.ctx, now))[0]!.readings.done).toBe(1);
    await read("20:05", "2.5");
    expect((await todayRound(A.ctx, est, at(day, "20:10")))[0]!.todayCount).toBe(2);
    const c = await registerCompleteness(A.ctx, est, { from: day, to: day }, at("2026-12-16", "09:00"));
    expect(c.temperatures).toMatchObject({ expected: 2, done: 2 });
  });
});

describe("C01-003 : écart clos quand l'enregistrement d'origine est annulé", () => {
  it("relevé, huile, température produit, analyse", async () => {
    await recordTemperatures(A.ctx, {
      establishmentId: est,
      entries: [{ equipmentId: frigo, temperature: "40", correctiveAction: "Contrôle refait tout de suite" }],
    });
    const [bad] = await db
      .select()
      .from(schema.temperatureReadings)
      .where(eq(schema.temperatureReadings.temperature, "40.0"));
    expect((await action("releve_hors_plage", bad!.id))!.closedAt).toBeNull();
    await cancelReading(A.ctx, bad!.id, "faute de frappe, 4,0 °C");
    const closed = (await action("releve_hors_plage", bad!.id))!;
    expect(closed.closedAt).not.toBeNull();
    expect(closed.actionTaken).toBe("Enregistrement annulé : faute de frappe, 4,0 °C");

    await recordOilCheck(A.ctx, {
      establishmentId: est,
      equipmentId: friteuse,
      kind: "controle",
      polarPct: "30",
      correctiveAction: "Huile changée tout de suite",
    });
    const [oil] = await db.select().from(schema.oilChecks);
    await cancelOilCheck(A.ctx, oil!.id, "mauvaise friteuse");
    expect((await action("huile", oil!.id))!.closedAt).not.toBeNull();

    const p = await startProductTemperature(A.ctx, {
      establishmentId: est,
      kind: "remise_en_temperature",
      productLabel: "Purée",
      temperature: "4",
    } as Parameters<typeof startProductTemperature>[1]);
    // 60 min 20 s : l'heure est dépassée (l'arrondi le jugeait conforme).
    const end = new Date(new Date(p.startAt).getTime() + 60 * 60_000 + 20_000);
    await expect(finishProductTemperature(A.ctx, { id: p.id, temperature: "70" }, end)).rejects.toThrow(/Non conforme/);
    await finishProductTemperature(
      A.ctx,
      { id: p.id, temperature: "70", correctiveAction: "Purée jetée et refaite" },
      end,
    );
    await cancelProductTemperature(A.ctx, p.id, "mauvais plat");
    expect((await action("temperature_produit", p.id))!.closedAt).not.toBeNull();

    const v = await recordLabVisit(A.ctx, { establishmentId: est, visitOn: "2026-12-01", samples: "Purée" });
    await setLabResult(A.ctx, v.id, { result: "non_conforme" });
    // Un résultat corrigé en conforme garde son écart ouvert (HX-04) ; seule l'annulation du passage le clôt.
    await setLabResult(A.ctx, v.id, { result: "conforme", correctionReason: "rapport rectifié par le laboratoire" });
    expect(await openOf("laboratoire")).toHaveLength(1);
    await cancelLabVisit(A.ctx, v.id, "autre restaurant");
    expect(await openOf("laboratoire")).toHaveLength(0);
    expect(await closeForCancelledSourceTx(db, A.ctx, { source: "huile", sourceIds: [], why: "rien" })).toBe(0);
  });
});

describe("C01-004 : réception corrigée", () => {
  it("un seul écart et un seul lot ouverts, quel que soit le nombre de corrections", async () => {
    const [item] = await db
      .insert(schema.purchaseItems)
      .values({ organizationId: A.ctx.organizationId, name: "Yaourt", unit: "pièce", category: "food" } as never)
      .returning();
    // Dates limites à venir quel que soit le jour où le test tourne (CA02-15).
    const dlc = addDays(todayParis(), 17),
      dlcFixed = addDays(todayParis(), 27);
    const line = { itemId: item!.id, label: "Yaourt", category: "laitier" as const, quantity: "10", dlc };
    const base = { establishmentId: est, supplierName: "Crémier", decision: "accepte" as const };
    const nc = {
      decision: "accepte_reserve" as const,
      declaredConform: false,
      problem: "Carton mouillé",
      correctiveAction: "Carton isolé, avoir demandé",
    };
    const openLots = () =>
      db
        .select()
        .from(schema.stockExpiryLots)
        .where(and(eq(schema.stockExpiryLots.itemId, item!.id), isNull(schema.stockExpiryLots.closedAt)));
    const a = await createReceptionControl(A.ctx, { ...base, ...nc, lines: [{ ...line, temperature: "4" }] });
    const fix = (replacesId: string) => ({ replacesId, correctionReason: "erreur de saisie" });
    const b = await createReceptionControl(A.ctx, {
      ...base,
      ...nc,
      ...fix(a.id),
      lines: [{ ...line, temperature: "5" }],
    });
    const c = await createReceptionControl(A.ctx, {
      ...base,
      ...nc,
      ...fix(b.id),
      lines: [{ ...line, temperature: "5" }],
    });
    expect(await openOf("reception")).toHaveLength(1);
    expect(await openLots()).toHaveLength(1);
    // Un salarié corrige en « conforme » : seul un responsable clôt l'écart (HX-01).
    const staff = { ...A.ctx, role: "staff" as const };
    const s1 = await createReceptionControl(staff, { ...base, ...fix(c.id), lines: [{ ...line, temperature: "4" }] });
    expect(await openOf("reception")).toHaveLength(1);
    // DLC corrigée : l'ancien lot sort des dates limites.
    const d = await createReceptionControl(A.ctx, {
      ...base,
      ...fix(s1.id),
      lines: [{ ...line, dlc: dlcFixed, temperature: "4" }],
    });
    expect((await openLots()).map((l) => l.expiresOn)).toEqual([dlcFixed]);
    expect(await openOf("reception")).toHaveLength(0);
    // De nouveau non conforme : un nouvel écart suivi, puis tout est clos à l'annulation.
    const e = await createReceptionControl(A.ctx, {
      ...base,
      ...nc,
      ...fix(d.id),
      lines: [{ ...line, temperature: "4" }],
    });
    expect(await openOf("reception")).toHaveLength(1);
    await cancelReceptionControl(A.ctx, e.id, "saisie en double");
    expect(await openOf("reception")).toHaveLength(0);
    expect(await openLots()).toHaveLength(0);
  });
  it("date impossible refusée avec un message clair", async () => {
    await expect(
      recordTrace(
        A.ctx,
        { establishmentId: est, productLabel: "Crème", usage: "ouverture", dlc: "2027-02-31" },
        null as never,
      ),
    ).rejects.toThrow(/DLC invalide/);
  });
});

describe("C01-006 : produits entamés après une fermeture", () => {
  it("fermé dimanche et lundi : la DLC de dimanche est encore signalée mardi", async () => {
    await saveClosedWeekdays(A.ctx, est, [0, 6]);
    await db.insert(schema.traceLabels).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      takenAt: at("2026-12-19", "20:00"),
      productLabel: "Crème entamée",
      usage: "ouverture",
      dlc: "2026-12-20",
      recordedBy: A.userId,
    });
    const names = async (day: string) =>
      (await openedProductsWatch(A.ctx, est, at(day, "10:00"))).map((o) => o.productLabel);
    expect(await names("2026-12-22")).toEqual(["Crème entamée"]);
    expect(await names("2026-12-23")).toEqual([]);
    await saveClosedWeekdays(A.ctx, est, null);
  });
});
