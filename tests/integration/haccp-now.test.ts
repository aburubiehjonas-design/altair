import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelReading, recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { deleteEquipment, saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { saveChecklistTemplate } from "@/lib/services/haccp/haccp-listes-controle";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import {
  getHaccpDaySettings,
  haccpNow,
  markOpenToday,
  runHaccpLateAlerts,
  removeClosure,
  saveClosedWeekdays,
  saveClosure,
  saveHaccpDaySettings,
  saveWitnessSamples,
} from "@/lib/services/haccp/haccp-now";
import { openOnDay } from "@/lib/services/haccp/haccp-jours-ouverts";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string, frigo: string, hotte: string;
// Lundi 14 décembre 2026, heure de Paris = UTC + 1.
const at = (hhmm: string) =>
  new Date(`2026-12-14T${String(Number(hhmm.slice(0, 2)) - 1).padStart(2, "0")}:${hhmm.slice(3)}:00Z`);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Maintenant");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Maintenant SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Ailleurs" })).id;
  frigo = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo légumes",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
      readingsPerDay: 2,
    })
  ).id;
  const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
  hotte = (
    await saveCleaningTask(A.ctx, null, {
      zoneId: zone.id,
      name: "Filtres de hotte",
      frequency: "jour",
      dueBy: "10:00",
    })
  ).id;
  await saveChecklistTemplate(A.ctx, null, {
    establishmentId: est,
    name: "Ouverture",
    items: ["Lavabo approvisionné"],
    dueBy: "11:30",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("À faire maintenant (v0.383)", () => {
  it("liste les tâches du jour dans l'ordre, avec le retard", async () => {
    const n = await haccpNow(A.ctx, est, at("10:45"));
    expect(n.open).toBe(true);
    expect(n.tasks.map((t) => [t.kind, t.dueBy, t.state])).toEqual([
      ["nettoyage", "10:00", "en_retard"],
      ["releve", "11:00", "maintenant"],
      ["liste", "11:30", "maintenant"],
      ["releve", "19:00", "plus_tard"],
    ]);
    expect(n.late).toBe(1);
    expect(n.tasks[0]!.cleaningTaskId).toBe(hotte);
  });

  it("un relevé et un nettoyage faits disparaissent de la liste", async () => {
    // Relevé hors ligne (heure de l'appareil) et poste nettoyé, datés du jour du test (les registres ne se modifient pas).
    await recordTemperatures(
      A.ctx,
      {
        establishmentId: est,
        entries: [{ equipmentId: frigo, temperature: "3", clientRef: "5b0b6f0e-1c1a-4d7e-9b44-2f6a1c3d9e01" }],
        offline: { readAt: at("10:50").toISOString() },
      },
      db,
      at("10:51"),
    );
    await db.insert(schema.cleaningRecords).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      taskId: hotte,
      doneAt: at("10:52"),
      recordedBy: A.userId,
    });
    const n = await haccpNow(A.ctx, est, at("10:55"));
    expect(n.tasks.map((t) => [t.kind, t.dueBy])).toEqual([
      ["liste", "11:30"],
      ["releve", "19:00"],
    ]);
    expect(n.late).toBe(0);
  });

  it("heures réglées par le responsable, refusées à un autre restaurant", async () => {
    await saveHaccpDaySettings(A.ctx, {
      establishmentId: est,
      readingTimes: ["18:30", "08:00", ""],
      alertAfterMinutes: 15,
    });
    expect(await getHaccpDaySettings(A.ctx, est)).toEqual({
      readingTimes: ["08:00", "18:30"],
      alertAfterMinutes: 15,
      closedWeekdays: null,
      closures: [],
      defaultDueBy: null,
      witnessSamples: false,
      saved: true,
    });
    await expect(
      saveHaccpDaySettings(A.ctx, { establishmentId: est, readingTimes: ["8h"], alertAfterMinutes: 15 }),
    ).rejects.toThrow(/Heure invalide/);
    await expect(
      saveHaccpDaySettings(B.ctx, { establishmentId: est, readingTimes: ["08:00"], alertAfterMinutes: 30 }),
    ).rejects.toThrow();
    await expect(haccpNow(B.ctx, est, at("10:00"))).rejects.toThrow();
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "haccp_day_settings.save"),
        ),
      );
    expect(audit).toHaveLength(1);
  });

  it("C01-087 : un rappel qui n'a pas pu partir n'est pas noté comme envoyé", async () => {
    await db.execute(
      sql`ALTER TABLE notifications ADD CONSTRAINT panne_test CHECK (kind <> 'haccp_en_retard') NOT VALID`,
    );
    try {
      await expect(runHaccpLateAlerts(at("11:50"))).rejects.toThrow();
    } finally {
      await db.execute(sql`ALTER TABLE notifications DROP CONSTRAINT panne_test`);
    }
    // Le test suivant envoie ce même rappel : il n'a pas été perdu.
    expect(await db.select().from(schema.haccpLateAlerts)).toHaveLength(0);
  });

  it("rappelle une seule fois au responsable une tâche en retard", async () => {
    // 11:50 : liste « Ouverture » (11:30) en retard de 20 min ≥ 15 min.
    await accesArrete(A.ctx.organizationId, true);
    expect((await runHaccpLateAlerts(at("11:50"))).sent).toBe(0);
    await accesArrete(A.ctx.organizationId, false);
    // C16-207 : personne pour le recevoir, le rappel n'est pas noté comme envoyé.
    await db.update(schema.users).set({ disabledAt: new Date() });
    expect(await runHaccpLateAlerts(at("11:50"))).toEqual({ sent: 0, establishments: 0 });
    await db.update(schema.users).set({ disabledAt: null });
    const r1 = await runHaccpLateAlerts(at("11:50"));
    expect(r1.sent).toBe(1);
    const again = await runHaccpLateAlerts(at("12:05"));
    expect(again.sent).toBe(0);
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.organizationId, A.ctx.organizationId),
          eq(schema.notifications.kind, "haccp_en_retard"),
        ),
      );
    expect(notes).toHaveLength(1);
    expect(notes[0]!.title).toBe("HACCP en retard au Bistrot : Ouverture");
    expect(notes[0]!.userId).toBe(A.userId);
    const other = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.organizationId, B.ctx.organizationId));
    expect(other).toHaveLength(0);
    expect(estB).toBeTruthy();
  });

  it("jour de fermeture d'après le planning : rien à faire, aucun rappel", async () => {
    const [emp] = await db
      .insert(schema.employees)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        team: "Cuisine",
        registryNumber: 1,
        firstName: "Léa",
        birthName: "Martin",
        lastName: "Martin",
        socialSecurityEnc: "secret",
      })
      .returning();
    await db.insert(schema.shifts).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      employeeId: emp!.id,
      date: "2026-12-22",
      startTime: "09:00",
      endTime: "15:00",
      team: "Cuisine",
      createdBy: A.userId,
    });
    // Lundi 21/12 : la semaine est planifiée (mardi), personne lundi et rien n'a été fait ce jour-là.
    const monday = new Date("2026-12-21T19:00:00Z");
    const n = await haccpNow(A.ctx, est, monday);
    expect(n.open).toBe(false);
    expect(n.late).toBe(0);
    expect((await runHaccpLateAlerts(monday)).sent).toBe(0);
  });

  it("C-01 : un jour où l'on a travaillé n'est jamais « fermé », une semaine pas encore planifiée est ouverte", async () => {
    const [emp] = await db.select().from(schema.employees).where(eq(schema.employees.establishmentId, est)).limit(1);
    await db.insert(schema.shifts).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      employeeId: emp!.id,
      date: "2026-12-15",
      startTime: "09:00",
      endTime: "15:00",
      team: "Cuisine",
      createdBy: A.userId,
    });
    // Lundi 14/12 : créneau le mardi 15 seulement, mais des relevés et un nettoyage ont été faits le 14.
    expect(await openOnDay(db, est, "2026-12-14")).toBe(true);
    // Mercredi 16/12 : même semaine, ni créneau ni activité.
    expect(await openOnDay(db, est, "2026-12-16")).toBe(false);
    // Un pointage le 16 le rouvre.
    await db.insert(schema.clockEvents).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      employeeId: emp!.id,
      kind: "in",
      at: new Date("2026-12-16T08:00:00Z"),
      day: "2026-12-16",
      source: "manuel",
      status: "ok",
      createdBy: A.userId,
    });
    expect(await openOnDay(db, est, "2026-12-16")).toBe(true);
    // Semaine du 28/12 : aucun créneau, planning pas encore fait = ouvert.
    expect(await openOnDay(db, est, "2026-12-30")).toBe(true);
  });

  it("jours de fermeture réglés et « On est ouvert » (H-06)", async () => {
    await saveClosedWeekdays(A.ctx, est, [0]);
    expect(await openOnDay(db, est, "2026-12-14")).toBe(false); // lundi fermé
    expect(await openOnDay(db, est, "2026-12-15")).toBe(true);
    await expect(saveClosedWeekdays(A.ctx, est, [0, 1, 2, 3, 4, 5, 6])).rejects.toThrow();
    await expect(saveClosedWeekdays(B.ctx, est, [1])).rejects.toThrow();
    await markOpenToday(A.ctx, est, at("09:00"));
    expect(await openOnDay(db, est, "2026-12-14")).toBe(true);
    expect(await openOnDay(db, est, "2026-12-21")).toBe(false); // lundi suivant : fermé à nouveau
    await saveClosedWeekdays(A.ctx, est, null);
    expect((await getHaccpDaySettings(A.ctx, est)).closedWeekdays).toBeNull();
  });

  it("HACCP-01/02 : fermeture exceptionnelle sans alerte, jours rouverts gardés dans l'historique", async () => {
    await saveClosure(A.ctx, est, { from: "2026-08-03", to: "2026-08-23", label: "Congés d'été" });
    expect(await openOnDay(db, est, "2026-08-10")).toBe(false);
    expect(await openOnDay(db, est, "2026-08-24")).not.toBe(false);
    await expect(saveClosure(A.ctx, est, { from: "2026-08-20", to: "2026-08-30" })).rejects.toThrow(/chevauche/);
    await expect(saveClosure(B.ctx, est, { from: "2026-09-01", to: "2026-09-01" })).rejects.toThrow();
    expect((await getHaccpDaySettings(A.ctx, est)).closures).toEqual([
      { from: "2026-08-03", to: "2026-08-23", label: "Congés d'été" },
    ]);
    // Deux lundis rouverts : le premier reste ouvert dans l'historique.
    await saveClosedWeekdays(A.ctx, est, [0]);
    await markOpenToday(A.ctx, est, new Date("2026-12-14T09:00:00+01:00"));
    await markOpenToday(A.ctx, est, new Date("2026-12-21T09:00:00+01:00"));
    expect(await openOnDay(db, est, "2026-12-14")).toBe(true);
    expect(await openOnDay(db, est, "2026-12-21")).toBe(true);
    expect(await openOnDay(db, est, "2026-12-28")).toBe(false);
    await removeClosure(A.ctx, est, "2026-08-03");
    expect((await getHaccpDaySettings(A.ctx, est)).closures).toEqual([]);
    await saveClosedWeekdays(A.ctx, est, null);
  });

  it("plats témoins : cachés par défaut, option de l'établissement (H-17)", async () => {
    expect((await getHaccpDaySettings(A.ctx, est)).witnessSamples).toBe(false);
    await saveWitnessSamples(A.ctx, est, true);
    expect((await getHaccpDaySettings(A.ctx, est)).witnessSamples).toBe(true);
    await expect(saveWitnessSamples(B.ctx, est, false)).rejects.toThrow();
  });
});

describe("Tournée du matin oubliée (C01-212)", () => {
  it("le relevé du soir, fait à l'heure, ne déclenche pas de rappel pour le soir", async () => {
    const co = await createCompany(A.ctx, { legalName: "Soir SAS" });
    const e = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Soir" })).id;
    const f = (
      await saveEquipment(A.ctx, null, {
        establishmentId: e,
        name: "Frigo bar",
        kind: "refrigerateur",
        tempMin: "0",
        tempMax: "4",
        readingsPerDay: 2,
      })
    ).id;
    // Créé la veille : le jour du test est une journée entière.
    await db.execute(sql`UPDATE equipment SET created_at = '2026-12-13T09:00:00Z' WHERE id = ${f}`);
    await recordTemperatures(
      A.ctx,
      {
        establishmentId: e,
        entries: [{ equipmentId: f, temperature: "3", clientRef: "5b0b6f0e-1c1a-4d7e-9b44-2f6a1c3d9e12" }],
        offline: { readAt: at("19:05").toISOString() },
      },
      db,
      at("19:06"),
    );
    const n = await haccpNow(A.ctx, e, at("19:40"));
    expect(n.tasks.map((t) => [t.key, t.state])).toEqual([["releve:11:00", "en_retard"]]);
    await runHaccpLateAlerts(at("19:40"));
    const keys = await db
      .select({ k: schema.haccpLateAlerts.taskKey })
      .from(schema.haccpLateAlerts)
      .where(eq(schema.haccpLateAlerts.establishmentId, e));
    expect(keys.map((x) => x.k)).toEqual(["releve:11:00"]);
  });

  it("relevé fait après le rappel puis annulé : la tâche est de nouveau en retard et se rappelle, une seule fois (C16-281)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Annulé SAS" });
    const e = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Midi" })).id;
    const f = (
      await saveEquipment(A.ctx, null, {
        establishmentId: e,
        name: "Frigo plats",
        kind: "refrigerateur",
        tempMin: "0",
        tempMax: "4",
        readingsPerDay: 2,
      })
    ).id;
    await db.execute(sql`UPDATE equipment SET created_at = '2026-12-13T09:00:00Z' WHERE id = ${f}`);
    const N = schema.notifications,
      D = schema.notificationDeliveries;
    const unread = async () =>
      (
        await db
          .select()
          .from(N)
          .where(and(eq(N.kind, "haccp_en_retard"), eq(N.href, `/haccp?e=${e}`)))
      ).filter((n) => !n.readAt).length;
    // Les alertes de l'essai portent l'heure réelle : on les remet au jour joué.
    const onThatDay = async (hhmm: string) => {
      await db
        .update(N)
        .set({ createdAt: at(hhmm) })
        .where(eq(N.href, `/haccp?e=${e}`));
      await db
        .update(D)
        .set({ createdAt: at(hhmm) })
        .where(eq(D.organizationId, A.ctx.organizationId));
    };
    expect((await runHaccpLateAlerts(at("12:45"))).sent).toBe(1);
    await onThatDay("12:45");
    await recordTemperatures(
      A.ctx,
      {
        establishmentId: e,
        entries: [{ equipmentId: f, temperature: "3", clientRef: "5b0b6f0e-1c1a-4d7e-9b44-2f6a1c3d9e13" }],
        offline: { readAt: at("12:50").toISOString() },
      },
      db,
      at("12:55"),
    );
    await runHaccpLateAlerts(at("13:05"));
    expect(await unread()).toBe(0);
    const [r] = await db
      .select({ id: schema.temperatureReadings.id })
      .from(schema.temperatureReadings)
      .where(eq(schema.temperatureReadings.equipmentId, f));
    await cancelReading(A.ctx, r!.id, "mauvais frigo");
    expect((await runHaccpLateAlerts(at("13:20"))).sent).toBe(1);
    expect(await unread()).toBe(1);
    expect((await runHaccpLateAlerts(at("13:35"))).sent).toBe(0);
    // C07-225 : le seul frigo est retiré des réglages, plus rien n'est à faire : le rappel ne reste pas « non lu ».
    await onThatDay("13:20");
    await deleteEquipment(A.ctx, f);
    await runHaccpLateAlerts(at("13:50"));
    expect(await unread()).toBe(0);
  });
});
