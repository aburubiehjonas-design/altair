import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { listCleaningRecords, recordCleaning } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { recordOilCheck } from "@/lib/services/haccp/haccp-huiles";
import {
  saveChecklistTemplate,
  submitChecklist,
  listChecklistTemplates,
} from "@/lib/services/haccp/haccp-listes-controle";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { readDossier } from "@/lib/services/haccp/haccp-dossier-lecture";
import { checklistBlocks } from "@/lib/services/haccp/haccp-dossier-registres";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, hotte: string, plonge: string, tpl: string;
const now = new Date("2026-12-14T15:00:00Z");
const ref1 = "11111111-1111-4111-8111-111111111111",
  ref2 = "22222222-2222-4222-8222-222222222222";
const all = { from: "2020-01-01", to: "2030-12-31" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Hors ligne");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Hors ligne SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cave voûtée" })).id;
  const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
  hotte = (await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Hotte", frequency: "jour" })).id;
  plonge = (await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Plonge", frequency: "jour" })).id;
  await saveChecklistTemplate(A.ctx, null, { establishmentId: est, name: "Ouverture", items: ["Lavabo", "Savon"] });
  tpl = (await listChecklistTemplates(A.ctx, est))[0]!.template.id;
});
afterAll(async () => {
  await pool.end();
});

describe("Nettoyage et listes saisis sans réseau (H-12)", () => {
  it("nettoyage : heure de l'appareil gardée, renvoi jamais compté deux fois", async () => {
    const offline = { at: "2026-12-14T11:20:00.000Z", clientRef: ref1 };
    expect(await recordCleaning(A.ctx, { establishmentId: est, taskIds: [hotte, plonge], offline }, db, {}, now)).toBe(
      2,
    );
    expect(await recordCleaning(A.ctx, { establishmentId: est, taskIds: [hotte, plonge], offline }, db, {}, now)).toBe(
      0,
    );
    const rows = await listCleaningRecords(A.ctx, [est], all);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.record.doneAt.toISOString() === offline.at)).toBe(true);
  });
  it("HACCP-08 : envoi en ligne avec identifiant d'appareil, renvoi sans doublon", async () => {
    const clientRef = "8e1c7a52-3b5f-4c1d-9a7e-2f4b6c8d0e13";
    // HX-16 (v0.614) : la hotte est déjà validée aujourd'hui (test précédent) ; un poste encore à faire.
    const zone = (
      await db.select().from(schema.cleaningZones).where(eq(schema.cleaningZones.establishmentId, est))
    )[0]!;
    const sol = (await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Sol", frequency: "jour" })).id;
    expect(await recordCleaning(A.ctx, { establishmentId: est, taskIds: [sol], clientRef }, db, {}, now)).toBe(1);
    expect(await recordCleaning(A.ctx, { establishmentId: est, taskIds: [sol], clientRef }, db, {}, now)).toBe(0);
  });
  it("heure future ou de plus de 72 h refusée, autre restaurant refusé", async () => {
    await expect(
      recordCleaning(
        A.ctx,
        { establishmentId: est, taskIds: [hotte], offline: { at: "2026-12-14T16:00:00.000Z", clientRef: ref2 } },
        db,
        {},
        now,
      ),
    ).rejects.toThrow(/futur/);
    await expect(
      recordCleaning(
        A.ctx,
        { establishmentId: est, taskIds: [hotte], offline: { at: "2026-12-10T10:00:00.000Z", clientRef: ref2 } },
        db,
        {},
        now,
      ),
    ).rejects.toThrow(/72 h/);
    await expect(
      recordCleaning(
        B.ctx,
        { establishmentId: est, taskIds: [hotte], offline: { at: "2026-12-14T14:00:00.000Z", clientRef: ref2 } },
        db,
        {},
        now,
      ),
    ).rejects.toThrow();
  });
  it("liste de contrôle : une seule fois, à l'heure de l'appareil", async () => {
    const input = {
      templateId: tpl,
      answers: [{ answer: "oui" as const }, { answer: "non" as const, comment: "Savon remis" }],
      offline: { at: "2026-12-14T08:05:00.000Z", clientRef: ref2 },
    };
    const r1 = await submitChecklist(A.ctx, input, db, {}, now);
    const r2 = await submitChecklist(A.ctx, input, db, {}, now);
    expect(r2.id).toBe(r1.id);
    expect(r1.doneAt.toISOString()).toBe("2026-12-14T08:05:00.000Z");
    const runs = await db
      .select()
      .from(schema.checklistRuns)
      .where(
        and(eq(schema.checklistRuns.organizationId, A.ctx.organizationId), eq(schema.checklistRuns.templateId, tpl)),
      );
    expect(runs).toHaveLength(1);
  });
  it("liste envoyée en ligne puis renvoyée depuis l'appareil (Wi-Fi sans Internet) : comptée une seule fois", async () => {
    const ref = "44444444-4444-4444-8444-444444444444";
    const input = { templateId: tpl, answers: [{ answer: "oui" as const }, { answer: "oui" as const }] };
    const online = await submitChecklist(A.ctx, { ...input, clientRef: ref }, db, {}, now);
    const kept = await submitChecklist(
      A.ctx,
      { ...input, offline: { at: "2026-12-14T14:00:00.000Z", clientRef: ref } },
      db,
      {},
      now,
    );
    expect(kept.id).toBe(online.id);
    const bad = await submitChecklist(A.ctx, { ...input, clientRef: "pas-un-uuid" }, db, {}, now);
    expect(bad.clientRef).toBeNull();
  });
  it("C01-083 : points renommés ou déplacés pendant la saisie, la réponse ne va jamais au mauvais point", async () => {
    await saveChecklistTemplate(A.ctx, null, { establishmentId: est, name: "Fermeture", items: ["Gaz", "Portes"] });
    const t = (await listChecklistTemplates(A.ctx, est)).find((x) => x.template.name === "Fermeture")!.template.id;
    const input = {
      templateId: t,
      labels: ["Gaz", "Portes"],
      answers: [{ answer: "oui" as const }, { answer: "non" as const, comment: "Porte de la réserve refermée" }],
    };
    await saveChecklistTemplate(A.ctx, t, { establishmentId: est, name: "Fermeture", items: ["Portes", "Gaz"] });
    await expect(submitChecklist(A.ctx, input, db, {}, now)).rejects.toThrow(/a changé pendant la saisie/);
    // Gardée sans réseau : la liste a été faite, elle est enregistrée avec les points que la personne a lus.
    const kept = await submitChecklist(
      A.ctx,
      { ...input, offline: { at: "2026-12-14T14:00:00.000Z", clientRef: "55555555-5555-4555-8555-555555555555" } },
      db,
      {},
      now,
    );
    expect(kept.answers.map((a) => [a.label, a.answer])).toEqual([
      ["Gaz", "oui"],
      ["Portes", "non"],
    ]);
    const [ca] = await db
      .select()
      .from(schema.haccpCorrectiveActions)
      .where(eq(schema.haccpCorrectiveActions.sourceId, kept.id));
    expect(ca!.title).toContain("Portes");
    const same = { ...input, labels: ["Portes", "Gaz"] };
    expect((await submitChecklist(A.ctx, same, db, {}, now)).answers[1]!.label).toBe("Gaz");
  });
  it("C01-300 : photo devenue obligatoire pendant l'attente du réseau, la liste gardée est enregistrée", async () => {
    const fiche = { establishmentId: est, name: "Réserve", items: ["Sol", "Rayons"] };
    await saveChecklistTemplate(A.ctx, null, fiche);
    const t = (await listChecklistTemplates(A.ctx, est)).find((x) => x.template.name === "Réserve")!.template.id;
    const input = {
      templateId: t,
      labels: fiche.items,
      answers: [{ answer: "oui" as const }, { answer: "non" as const, comment: "Carton au sol rangé" }],
      comment: "Livraison en cours",
    };
    await saveChecklistTemplate(A.ctx, t, { ...fiche, photoItems: [0] });
    await expect(submitChecklist(A.ctx, input, db, {}, now)).rejects.toThrow(/photo de preuve obligatoire/);
    const offline = { at: "2026-12-14T14:10:00.000Z", clientRef: "77777777-7777-4777-8777-777777777777" };
    const kept = await submitChecklist(A.ctx, { ...input, offline }, db, {}, now);
    expect([kept.yesCount, kept.noCount]).toEqual([1, 1]);
    // C01-301 : le commentaire général de la liste figure au dossier de contrôle, comme à l'écran.
    const bloc = JSON.stringify(
      checklistBlocks(await readDossier(A.ctx, est, { from: "2026-12-14", to: "2026-12-14" }, now, db, 1000)),
    );
    expect(bloc).toContain("Carton au sol rangé");
    expect(bloc).toContain("Commentaire : Livraison en cours");
  });
  it("C01-088 : poste ou liste retirés après la saisie sans réseau, huile sans action : enregistrés quand même", async () => {
    const mark = (n: number) => ({
      at: "2026-12-14T13:00:00.000Z",
      clientRef: `66666666-6666-4666-8666-66666666666${n}`,
    });
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cave" });
    const task = async (name: string) =>
      (await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name, frequency: "jour" })).id;
    const [sol, mur] = [await task("Sol"), await task("Mur")];
    const at = (t: string) => ({ archivedAt: new Date(t) });
    await db.update(schema.cleaningTasks).set(at("2026-12-13T10:00:00Z")).where(eq(schema.cleaningTasks.id, mur));
    const both = { establishmentId: est, taskIds: [sol, mur] };
    expect(await recordCleaning(A.ctx, { ...both, offline: mark(1) }, db, {}, now)).toBe(1);
    // Tour 23 : avec du réseau aussi, le poste retiré est écarté ; seul dans l'envoi, il est refusé.
    await expect(recordCleaning(A.ctx, { ...both, taskIds: [mur] }, db, {}, now)).rejects.toThrow(/archivé/);
    await saveChecklistTemplate(A.ctx, null, { establishmentId: est, name: "Retirée", items: ["Gaz"] });
    const t = (await listChecklistTemplates(A.ctx, est)).find((x) => x.template.name === "Retirée")!.template.id;
    await db
      .update(schema.checklistTemplates)
      .set(at("2026-12-14T14:00:00Z"))
      .where(eq(schema.checklistTemplates.id, t));
    const run = { templateId: t, answers: [{ answer: "oui" as const }] };
    expect((await submitChecklist(A.ctx, { ...run, offline: mark(2) }, db, {}, now)).templateId).toBe(t);
    await expect(submitChecklist(A.ctx, run, db, {}, now)).rejects.toThrow(/archivée/);
    const fryer = (
      await saveEquipment(A.ctx, null, { establishmentId: est, name: "Friteuse", kind: "friteuse", tempTracked: false })
    ).id;
    const oil = { establishmentId: est, equipmentId: fryer, kind: "controle" as const, temperature: "200" };
    const kept = await recordOilCheck(A.ctx, { ...oil, offline: mark(3) }, db, now);
    expect(kept).toMatchObject({
      conform: false,
      correctiveAction: "Action non indiquée : à préciser (saisi sans réseau)",
    });
    await expect(recordOilCheck(A.ctx, oil, db, now)).rejects.toThrow(/action corrective/);
  });
});
