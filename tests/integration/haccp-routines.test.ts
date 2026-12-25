import { removeClosure, saveClosure } from "@/lib/services/haccp/haccp-now";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "@/lib/db/pool";
import * as schema from "@/lib/db/schema";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import {
  archiveCleaning,
  deleteCleaning,
  moveCleaning,
  cleaningPlan,
  createCleaningPreset,
  saveCleaningTask,
  saveZone,
} from "@/lib/services/haccp/haccp-nettoyage-plan";
import {
  cancelChecklistRun,
  listChecklistRuns,
  listChecklistTemplates,
  saveChecklistTemplate,
  archiveChecklistTemplate,
  submitChecklist,
} from "@/lib/services/haccp/haccp-listes-controle";
import {
  cancelCleaningRecord,
  listCleaningRecords,
  recordCleaning,
} from "@/lib/services/haccp/haccp-nettoyage-releves";
import { cancelOilCheck, listFryers, listOilChecks, recordOilCheck } from "@/lib/services/haccp/haccp-huiles";
import { routineStats } from "@/lib/services/haccp/haccp-routines";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: AccessContext, fryer: string;
const all = { from: "2020-01-01", to: "2030-12-31" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Routines");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Routines SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  cook = { ...A.ctx, role: "staff" };
});
afterAll(async () => {
  await pool.end();
});

describe("plan de nettoyage", () => {
  it("plan type, puis zone et poste personnalisés", async () => {
    await createCleaningPreset(A.ctx, est);
    await expect(createCleaningPreset(A.ctx, est)).rejects.toThrow(/existe déjà/);
    const z = await saveZone(A.ctx, null, { establishmentId: est, name: "Cave" });
    await saveCleaningTask(A.ctx, null, { zoneId: z.id, name: "Rayonnages", frequency: "mois" });
    const plan = await cleaningPlan(A.ctx, est);
    expect(plan.map((p) => p.zone.name)).toEqual([
      "Cuisine",
      "Plonge",
      "Salle et bar",
      "Sanitaires et vestiaires",
      "Cave",
    ]);
    expect(plan.flatMap((p) => p.tasks).every((t) => t.due)).toBe(true);
    await expect(saveZone(cook, null, { establishmentId: est, name: "X" })).rejects.toThrow(PermissionDeniedError);
  });
  it("un cuisinier coche les postes faits ; ils ne sont plus à faire", async () => {
    const plan = await cleaningPlan(A.ctx, est);
    const cuisine = plan[0]!.tasks;
    expect(await recordCleaning(cook, { establishmentId: est, taskIds: [cuisine[0]!.id, cuisine[1]!.id] })).toBe(2);
    await expect(recordCleaning(cook, { establishmentId: est, taskIds: [] })).rejects.toThrow(/au moins un/);
    const after = (await cleaningPlan(A.ctx, est))[0]!.tasks;
    expect(after[0]!.due).toBe(false);
    expect(after[0]!.doneToday).toBe(1);
    expect(after[2]!.due).toBe(true);
    const week = await cleaningPlan(A.ctx, est, { now: new Date(Date.now() + 8 * 86_400_000) });
    expect(week[0]!.tasks[0]!.due).toBe(true);
  });
  it("archivage, historique, annulation et garde en base", async () => {
    const plan = await cleaningPlan(A.ctx, est);
    await archiveCleaning(A.ctx, "task", plan[0]!.tasks[6]!.id, true);
    await expect(recordCleaning(cook, { establishmentId: est, taskIds: [plan[0]!.tasks[6]!.id] })).rejects.toThrow(
      /archivé/,
    );
    const rows = await listCleaningRecords(A.ctx, [est], all);
    expect(rows).toHaveLength(2);
    await cancelCleaningRecord(A.ctx, rows[0]!.record.id, "Coché par erreur");
    await expect(
      db.execute(sql`update cleaning_records set comment = 'x' where id = ${rows[1]!.record.id}`),
    ).rejects.toThrow();
    await expect(listCleaningRecords(B.ctx, [est], all)).rejects.toThrow(PermissionDeniedError);
  });
  it("monter, descendre et supprimer (retiré si déjà nettoyé, passages gardés)", async () => {
    const names = async () => (await cleaningPlan(A.ctx, est)).map((p) => p.zone.name);
    const cave = (await cleaningPlan(A.ctx, est)).find((p) => p.zone.name === "Cave")!;
    await moveCleaning(A.ctx, "zone", cave.zone.id, "up");
    expect((await names()).slice(-2)).toEqual(["Cave", "Sanitaires et vestiaires"]);
    await moveCleaning(A.ctx, "zone", (await cleaningPlan(A.ctx, est))[0]!.zone.id, "up");
    expect((await names())[0]).toBe("Cuisine");
    const cuisine = (await cleaningPlan(A.ctx, est))[0]!.tasks;
    await moveCleaning(A.ctx, "task", cuisine[1]!.id, "down");
    expect((await cleaningPlan(A.ctx, est))[0]!.tasks[2]!.id).toBe(cuisine[1]!.id);
    await expect(moveCleaning(cook, "task", cuisine[1]!.id, "up")).rejects.toThrow(PermissionDeniedError);
    await expect(deleteCleaning(B.ctx, "task", cuisine[0]!.id)).rejects.toThrow();
    expect(await deleteCleaning(A.ctx, "task", cuisine[0]!.id)).toBe("archived");
    expect(await deleteCleaning(A.ctx, "task", cuisine[3]!.id)).toBe("deleted");
    expect(await deleteCleaning(A.ctx, "zone", cave.zone.id)).toBe("deleted");
    expect(await names()).not.toContain("Cave");
    expect(await deleteCleaning(A.ctx, "zone", (await cleaningPlan(A.ctx, est))[0]!.zone.id)).toBe("archived");
    expect(await listCleaningRecords(A.ctx, [est], all)).toHaveLength(2);
  });
});

const listActions = (runId: string) =>
  db.select().from(schema.haccpCorrectiveActions).where(eq(schema.haccpCorrectiveActions.sourceId, runId));

describe("listes de contrôle", () => {
  it("liste de contrôle créée puis remplissage oui / non / non évalué (pas de liste de contrôle type d'ouverture ni de fermeture)", async () => {
    await saveChecklistTemplate(A.ctx, null, {
      establishmentId: est,
      name: "Contrôles cuisine",
      items: ["Frigos relevés", "Frigo 2 relevé", "Plans désinfectés", "Poubelles vidées"],
    });
    const [open] = await listChecklistTemplates(A.ctx, est);
    expect(open!.template.name).toBe("Contrôles cuisine");
    const n = open!.template.items.length;
    const answers: { answer: "oui" | "non" | "na"; comment?: string }[] = Array.from({ length: n }, () => ({
      answer: "oui",
    }));
    answers[1] = { answer: "non" as const };
    await expect(submitChecklist(cook, { templateId: open!.template.id, answers })).rejects.toThrow(
      /indiquez ce qui a été fait/,
    );
    // C01-013 : « ok » ne dit pas ce qui a été fait.
    answers[1] = { answer: "non" as const, comment: "ok" };
    await expect(submitChecklist(cook, { templateId: open!.template.id, answers })).rejects.toThrow(
      /Dites en quelques/,
    );
    await expect(submitChecklist(cook, { templateId: open!.template.id, answers: answers.slice(1) })).rejects.toThrow(
      /a changé pendant la saisie/,
    );
    const run = await submitChecklist(cook, {
      templateId: open!.template.id,
      answers: answers.map((a, i) =>
        i === 1
          ? { answer: "non" as const, comment: "Frigo 2 relevé à 10 h" }
          : i === 2
            ? { answer: "na" as const }
            : a,
      ),
    });
    expect([run.yesCount, run.noCount, run.naCount]).toEqual([n - 2, 1, 1]);
    expect(run.answers[1]!.comment).toBe("Frigo 2 relevé à 10 h");
    // C01-013 : le « Non » ouvre un écart suivi, un seul pour la liste.
    const acts = await listActions(run.id);
    expect(acts).toHaveLength(1);
    expect(acts[0]).toMatchObject({
      source: "liste_controle",
      title: "Contrôles cuisine : « Frigo 2 relevé » non conforme",
      closedAt: null,
    });
    expect(acts[0]!.detail).toContain("Frigo 2 relevé à 10 h");
    const t = await listChecklistTemplates(A.ctx, est);
    expect(Number(t[0]!.doneToday)).toBe(1);
  });
  it("modifier un modèle ne change pas les listes de contrôle déjà remplies", async () => {
    const [open] = await listChecklistTemplates(A.ctx, est);
    await saveChecklistTemplate(A.ctx, open!.template.id, {
      establishmentId: est,
      name: "Contrôles du matin",
      items: ["Point unique"],
    });
    const runs = await listChecklistRuns(A.ctx, [est], all);
    expect(runs[0]!.run.templateName).toBe("Contrôles cuisine");
    expect(runs[0]!.run.answers.length).toBeGreaterThan(1);
    await expect(
      saveChecklistTemplate(A.ctx, null, { establishmentId: est, name: "Vide", items: [" "] }),
    ).rejects.toThrow(/au moins un point/);
    await cancelChecklistRun(A.ctx, runs[0]!.run.id, "Doublon");
    const [closed] = await listActions(runs[0]!.run.id);
    expect(closed!.closedAt).not.toBeNull();
    expect(closed!.actionTaken).toContain("Doublon");
  });
  it("tout « Oui » n'ouvre aucun écart ; plusieurs « Non » n'en ouvrent qu'un ; « ok » gardé sans réseau n'est pas perdu", async () => {
    const { id } = await saveChecklistTemplate(A.ctx, null, {
      establishmentId: est,
      name: "Fermeture",
      items: ["Gaz", "Porte"],
    });
    const send = (a: ["oui" | "non", string?][], offline?: { at: string; clientRef: string }) =>
      submitChecklist(cook, { templateId: id, answers: a.map(([answer, comment]) => ({ answer, comment })), offline });
    expect(await listActions((await send([["oui"], ["oui"]])).id)).toHaveLength(0);
    const two = await listActions(
      (
        await send([
          ["non", "Vanne fermée après rappel"],
          ["non", "Serrurier appelé"],
        ])
      ).id,
    );
    expect(two.map((x) => x.title)).toEqual(["Fermeture : 2 points non conformes"]);
    const kept = await send([["oui"], ["non", "ok"]], { at: new Date().toISOString(), clientRef: crypto.randomUUID() });
    expect(await listActions(kept.id)).toHaveLength(1);
    await archiveChecklistTemplate(A.ctx, id, true);
  });
});

describe("huiles de friture", () => {
  it("contrôle conforme, puis non conforme avec action", async () => {
    fryer = (
      await saveEquipment(A.ctx, null, {
        establishmentId: est,
        name: "Friteuse 1",
        kind: "friteuse",
        tempTracked: false,
      })
    ).id;
    expect((await listFryers(A.ctx, est)).map((f) => f.name)).toEqual(["Friteuse 1"]);
    const ok = await recordOilCheck(cook, {
      establishmentId: est,
      equipmentId: fryer,
      kind: "controle",
      temperature: "170",
      polarPct: "18",
    });
    expect(ok.conform).toBe(true);
    await expect(
      recordOilCheck(cook, { establishmentId: est, equipmentId: fryer, kind: "controle", polarPct: "27,5" }),
    ).rejects.toThrow(/action corrective/);
    const bad = await recordOilCheck(cook, {
      establishmentId: est,
      equipmentId: fryer,
      kind: "controle",
      polarPct: "27,5",
      correctiveAction: "Huile changée",
    });
    expect(bad.conform).toBe(false);
    await expect(recordOilCheck(cook, { establishmentId: est, equipmentId: fryer, kind: "controle" })).rejects.toThrow(
      /saisissez/,
    );
    expect((await recordOilCheck(cook, { establishmentId: est, equipmentId: fryer, kind: "changement" })).conform).toBe(
      true,
    );
  });
  it("seule une friteuse accepte un contrôle d'huile", async () => {
    const frigo = (
      await saveEquipment(A.ctx, null, { establishmentId: est, name: "Frigo", kind: "refrigerateur", tempMax: "4" })
    ).id;
    await expect(
      recordOilCheck(cook, { establishmentId: est, equipmentId: frigo, kind: "changement" }),
    ).rejects.toThrow(/Friteuse introuvable/);
  });
  it("historique et annulation", async () => {
    const rows = await listOilChecks(A.ctx, [est], all);
    expect(rows).toHaveLength(3);
    await expect(cancelOilCheck(cook, rows[0]!.check.id, "erreur")).rejects.toThrow(PermissionDeniedError);
    await cancelOilCheck(A.ctx, rows[0]!.check.id, "Erreur de bac");
  });
});

describe("tableau de bord", () => {
  it("synthèse nettoyage, listes de contrôle et huiles", async () => {
    const s = await routineStats(A.ctx, est);
    expect(s.cleaning.total).toBe(1);
    expect(s.cleaning.freshness).toBe("ok");
    expect(s.cleaning.dueToday).toBeGreaterThan(5);
    expect(s.checklists.templates).toBe(1);
    expect(s.checklists.notDoneToday).toEqual(["Contrôles du matin"]);
    expect(s.oils.total).toBe(2);
    // Une huile, et les deux listes « Fermeture » avec un « Non ».
    expect(s.nonConform7d).toBe(3);
    expect(s.nonConform).toEqual({ checklists: 2, huiles: 1 });
  });

  it("heure limite d'une liste de contrôle : contrôle de saisie et retard du jour", async () => {
    await expect(
      saveChecklistTemplate(A.ctx, null, { establishmentId: est, name: "Midi", items: ["Point"], dueBy: "25:00" }),
    ).rejects.toThrow(/Heure limite/);
    const t = await saveChecklistTemplate(A.ctx, null, {
      establishmentId: est,
      name: "Avant service",
      items: ["Point"],
      dueBy: "11:30",
    });
    expect(t.dueBy).toBe("11:30");
    const morning = await routineStats(A.ctx, est, new Date("2026-06-15T08:00:00Z")); // 10:00 à Paris
    expect(morning.checklists.lateToday).not.toContain("Avant service (avant 11:30)");
    const noon = await routineStats(A.ctx, est, new Date("2026-06-15T10:00:00Z")); // 12:00 à Paris
    expect(noon.checklists.lateToday).toContain("Avant service (avant 11:30)");
    const cleared = await saveChecklistTemplate(A.ctx, t.id, {
      establishmentId: est,
      name: "Avant service",
      items: ["Point"],
      dueBy: "",
    });
    expect(cleared.dueBy).toBeNull();
    // C01-146 : sans heure, la liste prend l'heure automatique (15 h) ; un jour fermé, rien n'est attendu.
    const late = await routineStats(A.ctx, est, new Date("2026-06-15T14:00:00Z")); // 16:00 à Paris
    expect(late.checklists.lateToday).toContain("Avant service (avant 15:00)");
    await saveClosure(A.ctx, est, { from: "2026-06-15", to: "2026-06-15", label: "Congés" });
    const closed = await routineStats(A.ctx, est, new Date("2026-06-15T14:00:00Z"));
    expect(closed.open).toBe(false);
    expect(closed.checklists).toMatchObject({ lateToday: [], notDoneToday: [] });
    expect(closed.cleaning).toMatchObject({ lateToday: [], dueToday: 0 });
    await removeClosure(A.ctx, est, "2026-06-15");
  });

  it("heure limite d'un poste de nettoyage : retard le jour où il est à faire", async () => {
    const z = await saveZone(A.ctx, null, { establishmentId: est, name: "Terrasse" });
    await expect(
      saveCleaningTask(A.ctx, null, { zoneId: z.id, name: "Sol", frequency: "jour", dueBy: "9h" }),
    ).rejects.toThrow(/Heure limite/);
    const t = await saveCleaningTask(A.ctx, null, {
      zoneId: z.id,
      name: "Tables terrasse",
      frequency: "jour",
      dueBy: "11:00",
    });
    expect(t.dueBy).toBe("11:00");
    const at10 = await routineStats(A.ctx, est, new Date("2026-06-15T08:00:00Z")); // 10:00 à Paris
    expect(at10.cleaning.lateToday).not.toContain("Tables terrasse (avant 11:00)");
    const at12 = await routineStats(A.ctx, est, new Date("2026-06-15T10:00:00Z"));
    expect(at12.cleaning.lateToday).toContain("Tables terrasse (avant 11:00)");
    const plan = await cleaningPlan(A.ctx, est, { now: new Date("2026-06-15T10:00:00Z") });
    expect(plan.flatMap((p) => p.tasks).find((x) => x.id === t.id)).toMatchObject({ due: true, late: true });
    const cleared = await saveCleaningTask(A.ctx, t.id, {
      zoneId: z.id,
      name: "Tables terrasse",
      frequency: "jour",
      dueBy: "",
    });
    expect(cleared.dueBy).toBeNull();
  });
});
