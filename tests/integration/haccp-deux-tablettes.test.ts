import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  cancelChecklistRun,
  checklistDoneToday,
  saveChecklistTemplate,
  submitChecklist,
} from "@/lib/services/haccp/haccp-listes-controle";
import { recordCleaning } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { addCoolingPoint, finishCooling, startCooling } from "@/lib/services/haccp/haccp-cooling";
import { closeCorrectiveAction } from "@/lib/services/haccp/haccp-corrective";
import { openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective-commun";
import { saveContract } from "@/lib/services/haccp/pest-control";
import { recordLabVisit, saveLabContract, setLabResult } from "@/lib/services/haccp/lab-sampling";
import {
  cancelProductTemperature,
  finishProductTemperature,
  startProductTemperature,
} from "@/lib/services/haccp/haccp-trace-temperatures";
import { addThermometer, recordThermometerCheck } from "@/lib/services/haccp/haccp-thermometers";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Appli HACCP, tour 15 : deux tablettes dans la même cuisine, le même geste au même instant. Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lea: AccessContext, tom: AccessContext;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Deux tablettes");
  const co = await createCompany(A.ctx, { legalName: "Deux SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cuisine" })).id;
  const tomId = await createUser({ email: "tom@deux.test", password: "MotDePasseTest-1234", displayName: "Tom" });
  const staff = { ...A.ctx, role: "staff" as const, permissions: new Set(["haccp.view", "haccp.record"] as const) };
  lea = staff;
  tom = { ...staff, userId: tomId };
});
afterAll(async () => {
  await pool.end();
});
const reussis = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === "fulfilled").length;

describe("deux tablettes au même instant", () => {
  it("même poste de nettoyage : une seule ligne au registre, l'autre tablette est prévenue", async () => {
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
    for (let i = 0; i < 5; i++) {
      const task = await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: `Poste ${i}`, frequency: "jour" });
      const r = await Promise.allSettled(
        [lea, tom, lea, tom].map((c) => recordCleaning(c, { establishmentId: est, taskIds: [task.id] })),
      );
      expect(reussis(r)).toBe(1);
      const refus = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
      expect(String(refus.reason)).toMatch(/déjà validé aujourd'hui/);
      const R = schema.cleaningRecords;
      const rows = await db
        .select()
        .from(R)
        .where(and(eq(R.taskId, task.id), isNull(R.cancelledAt)));
      expect(rows).toHaveLength(1);
    }
  });

  it("mesure et fin d'un même refroidissement : jamais une mesure après la fin ni une fin qui l'ignore", async () => {
    const t0 = Date.now();
    const at = (min: number) => new Date(t0 + min * 60_000);
    for (let i = 0; i < 5; i++) {
      const s = await startCooling(lea, { establishmentId: est, productLabel: `Sauce ${i}`, temperature: "75" });
      // La mesure porte une heure plus tardive que la fin : les deux ne peuvent pas être vraies ensemble.
      const r = await Promise.allSettled([
        addCoolingPoint(lea, { id: s.id, temperature: "20" }, at(80)),
        finishCooling(tom, { id: s.id, temperature: "3" }, at(60)),
      ]);
      expect(reussis(r)).toBe(1);
    }
  });

  it("C01-375 : suivi fini ou annulé par un collègue, le refus dit sa mesure et que l'autre n'est pas gardée", async () => {
    const s = await startCooling(lea, { establishmentId: est, productLabel: "Velouté", temperature: "75" });
    await finishCooling(tom, { id: s.id, temperature: "3.5" });
    const refus = /« Velouté » est déjà terminé à 3,5 °C \(à .+\) : votre mesure n'est pas enregistrée/;
    await expect(finishCooling(lea, { id: s.id, temperature: "8" })).rejects.toThrow(refus);
    await expect(addCoolingPoint(lea, { id: s.id, temperature: "8" })).rejects.toThrow(refus);

    const chaud = () =>
      startProductTemperature(lea, {
        establishmentId: est,
        kind: "remise_en_temperature",
        productLabel: "Gratin",
        temperature: "4",
      });
    const g = await chaud();
    const r = await Promise.allSettled(
      [lea, tom].map((c) => finishProductTemperature(c, { id: g.id, temperature: "70" })),
    );
    expect(reussis(r)).toBe(1);
    expect(String((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason)).toMatch(
      /« Gratin » est déjà terminé à 70,0 °C .+votre mesure n'est pas enregistrée/,
    );
    const h = await chaud();
    await cancelProductTemperature(A.ctx, h.id, "Plat jeté avant la fin");
    await expect(finishProductTemperature(lea, { id: h.id, temperature: "70" })).rejects.toThrow(
      /« Gratin » est annulé/,
    );
  });

  it("liste déjà remplie : l'écran sait par qui, sans compter la veille ni un passage annulé", async () => {
    const { id } = await saveChecklistTemplate(A.ctx, null, {
      establishmentId: est,
      name: "Ouverture",
      items: ["Hotte allumée"],
    });
    expect(await checklistDoneToday(lea, id)).toBeNull();
    const run = await submitChecklist(tom, { templateId: id, answers: [{ answer: "oui" }] });
    expect(await checklistDoneToday(lea, id)).toMatchObject({ id: run.id, by: "Tom" });
    expect(await checklistDoneToday(lea, id, { now: new Date(Date.now() + 48 * 3_600_000) })).toBeNull();
    const autre = await makeTenant("Autre maison");
    await expect(checklistDoneToday(autre.ctx, id)).rejects.toThrow(/introuvable/);
    await cancelChecklistRun(A.ctx, run.id, "Rempli par erreur");
    expect(await checklistDoneToday(lea, id)).toBeNull();
  });

  it("même écart : la proposition du premier reste, celle du second est refusée avec la raison", async () => {
    const id = await openCorrectiveActionTx(db, {
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "manuel",
      dedupKey: "deux-tablettes",
      title: "Vitrine ouverte",
    });
    await closeCorrectiveAction(lea, id, {
      immediateAction: null,
      actionTaken: "Vitrine refermée et produits contrôlés",
    });
    await expect(
      closeCorrectiveAction(tom, id, { immediateAction: null, actionTaken: "Joint de la vitrine nettoyé" }),
    ).rejects.toThrow(/Un collègue a déjà proposé/);
    // Son auteur peut encore la préciser ; le responsable clôt toujours.
    await closeCorrectiveAction(lea, id, { immediateAction: null, actionTaken: "Vitrine refermée, deux plats jetés" });
    expect((await closeCorrectiveAction(A.ctx, id, "Vu sur place, joint à changer")).closed).toBe(true);
    await expect(closeCorrectiveAction(tom, id, "Joint de la vitrine nettoyé")).rejects.toThrow(/déjà close/);
  });

  it("C01-198 : résultat du laboratoire rendu deux fois en même temps, le premier n'est jamais effacé", async () => {
    for (let i = 0; i < 4; i++) {
      const v = await recordLabVisit(lea, { establishmentId: est, visitOn: "2026-12-01" });
      const r = await Promise.allSettled([
        setLabResult(lea, v.id, { result: "non_conforme", resultNote: "Listeria" }),
        setLabResult(tom, v.id, { result: "conforme" }),
      ]);
      expect(reussis(r)).toBe(1);
      const refus = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
      expect(String(refus.reason)).toMatch(/collègue vient de modifier|seul un responsable/);
      const [row] = await db.select().from(schema.labVisits).where(eq(schema.labVisits.id, v.id));
      expect(row!.result).toBe(r[0]!.status === "fulfilled" ? "non_conforme" : "conforme");
    }
  });

  it("C01-199 : thermomètre remplacé sur deux tablettes à la fois, un seul neuf", async () => {
    const H = schema.haccpThermometers;
    for (let i = 0; i < 4; i++) {
      const t = await addThermometer(A.ctx, { establishmentId: est, name: `Sonde ${i}` });
      const input = { thermometerId: t.id, measured: "4", action: "remplace" as const };
      const r = await Promise.allSettled([recordThermometerCheck(lea, input), recordThermometerCheck(tom, input)]);
      expect(reussis(r)).toBe(1);
      const actifs = await db
        .select()
        .from(H)
        .where(and(eq(H.name, `Sonde ${i}`), isNull(H.archivedAt)));
      expect(actifs).toHaveLength(1);
    }
  });

  it("C01-200 : deux nouveaux contrats au même instant, un seul reste actif", async () => {
    const contrat = (name: string) => ({ establishmentId: est, providerName: name, visitsPerYear: "4" });
    for (let i = 0; i < 4; i++) {
      await Promise.all([saveContract(A.ctx, null, contrat("Un")), saveContract(A.ctx, null, contrat("Deux"))]);
      await Promise.all([saveLabContract(A.ctx, null, contrat("Un")), saveLabContract(A.ctx, null, contrat("Deux"))]);
    }
    for (const C of [schema.pestControlContracts, schema.labContracts])
      expect(
        await db
          .select({ id: C.id })
          .from(C)
          .where(and(eq(C.establishmentId, est), isNull(C.archivedAt))),
      ).toHaveLength(1);
  });
});
