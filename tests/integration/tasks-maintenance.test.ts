import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db, pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp";
import {
  cancelCompletion,
  completeTask,
  dayTasks,
  listCompletions,
  saveTask,
  setTaskArchived,
  taskStats,
} from "@/lib/services/steering/tasks";
import {
  cancelIntervention,
  equipmentRegister,
  getIssue,
  listIssues,
  listInterventions,
  maintenanceCost,
  maintenanceStats,
  readIssuePhoto,
  recordIntervention,
  reportIssue,
  saveEquipmentDetails,
  setIssueStatus,
} from "@/lib/services/compliance/maintenance";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: AccessContext, dish: string;
// Mercredi 2 décembre 2026, 10 h à Paris.
const wed10 = new Date("2026-12-02T09:00:00Z");
const at = (iso: string, h: number) => new Date(`${iso}T${String(h - 1).padStart(2, "0")}:00:00Z`);
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tâches");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Tâches SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  cook = { ...A.ctx, role: "staff" };
  dish = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Lave-vaisselle",
      kind: "lave_vaisselle",
      tempTracked: false,
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("tâches planifiées", () => {
  it("création : règles de fréquence et droits", async () => {
    const start = new Date("2026-11-30T08:00:00Z"); // lundi
    await saveTask(
      A.ctx,
      null,
      { establishmentId: est, title: "Sortir les poubelles", frequency: "daily", dueTime: "23:00" },
      start,
    );
    await saveTask(
      A.ctx,
      null,
      {
        establishmentId: est,
        title: "Commande boucher",
        frequency: "weekly",
        weekdays: [1, 3],
        dueTime: "09:30",
        category: "commandes",
      },
      start,
    );
    await saveTask(
      A.ctx,
      null,
      { establishmentId: est, title: "Inventaire du mois", frequency: "monthly", monthDay: 31 },
      start,
    );
    await saveTask(
      A.ctx,
      null,
      { establishmentId: est, title: "Détartrage machine", frequency: "once", onceDate: "2026-12-03" },
      start,
    );
    await expect(saveTask(A.ctx, null, { establishmentId: est, title: "X", frequency: "weekly" })).rejects.toThrow(
      /jour de la semaine/,
    );
    await expect(
      saveTask(A.ctx, null, { establishmentId: est, title: "X", frequency: "daily", dueTime: "25:00" }),
    ).rejects.toThrow(/Heure invalide/);
    await expect(saveTask(cook, null, { establishmentId: est, title: "X", frequency: "daily" })).rejects.toThrow(
      PermissionDeniedError,
    );
  });
  it("le mercredi à 10 h : la commande du boucher est en retard, les poubelles pas encore", async () => {
    const d = await dayTasks(cook, est, wed10);
    expect(d.tasks.map((t) => t.task.title).sort()).toEqual(["Commande boucher", "Sortir les poubelles"]);
    expect(d.late).toBe(1);
    expect(d.tasks.find((t) => t.late)!.task.title).toBe("Commande boucher");
    expect((await dayTasks(cook, est, at("2026-12-31", 12))).tasks.map((t) => t.task.title)).toContain(
      "Inventaire du mois",
    );
    expect((await dayTasks(cook, est, at("2027-02-28", 12))).tasks.map((t) => t.task.title)).toContain(
      "Inventaire du mois",
    );
    expect((await dayTasks(cook, est, at("2026-11-29", 12))).tasks).toHaveLength(0);
  });
  it("un cuisinier coche une tâche une seule fois ; annulation par la direction", async () => {
    const d = await dayTasks(cook, est, wed10);
    const butcher = d.tasks.find((t) => t.task.title === "Commande boucher")!.task.id;
    await completeTask(cook, { taskId: butcher, comment: "Commandé par téléphone" }, wed10);
    await expect(completeTask(cook, { taskId: butcher }, wed10)).rejects.toThrow(/déjà cochée/);
    const inv = (await dayTasks(A.ctx, est, at("2026-12-31", 12))).tasks.find(
      (t) => t.task.title === "Inventaire du mois",
    )!.task.id;
    await expect(completeTask(cook, { taskId: inv }, wed10)).rejects.toThrow(/pas prévue aujourd'hui/);
    const after = await dayTasks(cook, est, wed10);
    expect(after.done).toBe(1);
    expect(after.late).toBe(0);
    const comps = await listCompletions(A.ctx, est, { from: "2026-12-01", to: "2026-12-31" });
    await expect(cancelCompletion(cook, comps[0]!.c.id, "erreur")).rejects.toThrow(PermissionDeniedError);
    await cancelCompletion(A.ctx, comps[0]!.c.id, "Pas encore commandé");
    await expect(
      db.execute(sql`update task_completions set comment = 'x' where id = ${comps[0]!.c.id}`),
    ).rejects.toThrow();
    await completeTask(cook, { taskId: butcher }, wed10);
    const st = await taskStats(A.ctx, est, wed10);
    expect(st.today).toMatchObject({ total: 2, done: 1, late: 0 });
    expect(st.week.expected).toBeGreaterThan(st.week.done);
  });
  it("archivage et cloisonnement", async () => {
    const d = await dayTasks(A.ctx, est, wed10);
    await setTaskArchived(A.ctx, d.tasks[0]!.task.id, true);
    expect((await dayTasks(A.ctx, est, wed10)).tasks).toHaveLength(1);
    await expect(dayTasks(B.ctx, est, wed10)).rejects.toThrow(PermissionDeniedError);
  });
});

describe("maintenance", () => {
  it("fiche équipement et échéance d'entretien calculée", async () => {
    await saveEquipmentDetails(A.ctx, dish, {
      brand: "Marque",
      serialNumber: "SN-1",
      installedOn: "2026-01-10",
      warrantyUntil: "2028-01-10",
      serviceEveryMonths: "6",
      servicePartner: "Froid Service",
    });
    await expect(saveEquipmentDetails(cook, dish, {})).rejects.toThrow(PermissionDeniedError);
    const reg = await equipmentRegister(A.ctx, est, wed10);
    expect(reg[0]).toMatchObject({ nextDue: "2026-07-10", due: "overdue", underWarranty: true, openIssues: 0 });
  });
  it("panne signalée par un cuisinier avec photo, prise en charge puis réparée par une intervention chiffrée", async () => {
    const i = await reportIssue(
      cook,
      { equipmentId: dish, title: "Ne chauffe plus au rinçage", severity: "bloquant" },
      jpeg,
    );
    expect((await readIssuePhoto(A.ctx, i.id)).mime).toBe("image/jpeg");
    expect((await maintenanceStats(A.ctx, est, wed10)).blockingIssues).toBe(1);
    await expect(setIssueStatus(cook, { id: i.id, status: "en_cours" })).rejects.toThrow(PermissionDeniedError);
    await setIssueStatus(A.ctx, { id: i.id, status: "en_cours" });
    await expect(setIssueStatus(A.ctx, { id: i.id, status: "resolu" })).rejects.toThrow(/ce qui a été fait/);
    await expect(
      recordIntervention(
        A.ctx,
        {
          equipmentId: dish,
          issueId: i.id,
          performedOn: "2026-12-30",
          kind: "curative",
          description: "Résistance changée",
        },
        wed10,
      ),
    ).rejects.toThrow(/futur/);
    await expect(
      recordIntervention(
        A.ctx,
        { equipmentId: dish, performedOn: "2026-12-01", kind: "curative", description: "X", costHt: "12.345.6" },
        wed10,
      ),
    ).rejects.toThrow(/Coût invalide/);
    const r = await recordIntervention(
      A.ctx,
      {
        equipmentId: dish,
        issueId: i.id,
        performedOn: "2026-12-01",
        kind: "curative",
        provider: "Froid Service",
        description: "Résistance de rinçage changée",
        costHt: "245,80",
        resolveIssue: true,
      },
      wed10,
    );
    expect(r.costHt).toBe("245.80");
    expect(r.nextDueOn).toBeNull();
    expect((await getIssue(A.ctx, i.id)).status).toBe("resolu");
    await recordIntervention(
      A.ctx,
      {
        equipmentId: dish,
        performedOn: "2026-12-02",
        kind: "preventive",
        description: "Entretien semestriel",
        costHt: "120",
      },
      wed10,
    );
    const reg = await equipmentRegister(A.ctx, est, wed10);
    expect(reg[0]).toMatchObject({ lastServiceOn: "2026-12-02", nextDue: "2027-06-02", due: "ok", openIssues: 0 });
    expect(await maintenanceCost(A.ctx, est, "2026-12-01", "2026-12-31")).toEqual({
      totalHt: "365.80",
      priced: 2,
      count: 2,
    });
    expect(reg[0]).toMatchObject({ cost12Ht: "365.80", interventions12: 2, priced12: 2, repairs12: 1, verdict: null });
    await expect(saveEquipmentDetails(A.ctx, dish, { serviceEveryMonths: "6", purchasePriceHt: "-5" })).rejects.toThrow(
      /Coût invalide/,
    );
    await saveEquipmentDetails(A.ctx, dish, { brand: "Marque", serviceEveryMonths: "6", purchasePriceHt: "600,00" });
    const [withPrice] = await equipmentRegister(A.ctx, est, wed10);
    expect(withPrice!.equipment.purchasePriceHt).toBe("600.00");
    expect(withPrice!.verdict).toEqual({ ratioPct: 61, replace: true });
  });
  it("annulation d'une intervention, garde en base, cloisonnement", async () => {
    const list = await listInterventions(A.ctx, est, { equipmentId: dish });
    await cancelIntervention(A.ctx, list[0]!.i.id, "Doublon de saisie");
    expect((await maintenanceCost(A.ctx, est, "2026-12-01", "2026-12-31")).totalHt).toBe("245.80");
    await expect(
      db.execute(sql`update maintenance_interventions set cost_ht = 1 where id = ${list[0]!.i.id}`),
    ).rejects.toThrow();
    await expect(db.execute(sql`delete from maintenance_issues`)).rejects.toThrow();
    expect(await maintenanceCost(A.ctx, est, "2025-01-01", "2025-12-31")).toEqual({
      totalHt: null,
      priced: 0,
      count: 0,
    });
    expect(await listIssues(A.ctx, est, { openOnly: true })).toHaveLength(0);
    await expect(listIssues(B.ctx, est)).rejects.toThrow(PermissionDeniedError);
    await expect(reportIssue(B.ctx, { equipmentId: dish, title: "Panne", severity: "mineur" }, null)).rejects.toThrow();
  });
});
