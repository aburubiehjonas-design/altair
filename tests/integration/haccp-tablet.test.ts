import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { recordCleaning } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { saveChecklistTemplate, submitChecklist } from "@/lib/services/haccp/haccp-listes-controle";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { UNIDENTIFIED_TRACE_LABEL, completeTrace, recordTrace } from "@/lib/services/haccp/haccp-trace";
import { haccpHistory, matchesSearch } from "@/lib/services/haccp/haccp-history";
import { dailyStatus, haccpDailyGrid } from "@/lib/services/haccp/haccp-daily";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { serviceDay } from "@/lib/haccp/service-time";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, frigo: string, cuisine: AccessContext;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(64).fill(0)]);
/** Journée HACCP (jusqu'à 4 h) : ces tests passent aussi la nuit. */
const today = () => serviceDay(new Date());
const period = () => ({ from: today(), to: today() });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tablette");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Tablette SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Soleil test" })).id;
  frigo = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo cuisine 1",
      kind: "refrigerateur",
      location: "Cuisine",
      tempMin: "0",
      tempMax: "4",
      readingsPerDay: 2,
    })
  ).id;
  await saveEquipment(A.ctx, null, {
    establishmentId: est,
    name: "Congélateur glaces 1",
    kind: "congelateur",
    location: "Sous-sol",
    tempMin: "-25",
    tempMax: "-18",
    readingsPerDay: 1,
  });
  cuisine = { ...A.ctx, role: "cuisine" };
});
afterAll(async () => {
  await pool.end();
});

describe("historique par module", () => {
  it("relevés, nettoyage et étiquettes d'une période ; recherche sans accents ; autre organisation refusée", async () => {
    await recordTemperatures(cuisine, { establishmentId: est, entries: [{ equipmentId: frigo, temperature: "3,1" }] });
    await recordTemperatures(cuisine, {
      establishmentId: est,
      entries: [{ equipmentId: frigo, temperature: "6", correctiveAction: "Porte refermée" }],
    });
    await recordTemperatures(cuisine, { establishmentId: est, entries: [{ equipmentId: frigo, temperature: "2" }] });
    const zone = (await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" })).id;
    const task = (
      await saveCleaningTask(A.ctx, null, {
        zoneId: zone,
        name: "Plans de travail",
        frequency: "jour",
        method: "Désinfectant",
      })
    ).id;
    await recordCleaning(cuisine, { establishmentId: est, taskIds: [task] });
    const temps = await haccpHistory(cuisine, [est], "temperatures", period());
    expect(temps).toHaveLength(3);
    expect(temps.find((r) => r.conform === false)).toMatchObject({ item: "Frigo cuisine 1", action: "Porte refermée" });
    expect(await haccpHistory(cuisine, [est], "temperatures", period(), "frigo CUISINE")).toHaveLength(3);
    expect(await haccpHistory(cuisine, [est], "temperatures", period(), "congélateur")).toHaveLength(0);
    expect(await haccpHistory(cuisine, [est], "nettoyage", period(), "plans")).toMatchObject([
      { item: "Cuisine › Plans de travail", value: "Fait" },
    ]);
    expect(matchesSearch({ item: "Crème entamée", detail: "" }, "creme")).toBe(true);
    await expect(haccpHistory(B.ctx, [est], "temperatures", period())).rejects.toThrow();
  });
});

describe("suivi jour par jour", () => {
  it("relevés comptés jusqu'au nombre prévu par équipement, nettoyage quotidien, listes de contrôle sans modèle", async () => {
    const g = await haccpDailyGrid(cuisine, est, { days: 7 });
    expect(g.days).toHaveLength(7);
    expect(g.days.at(-1)).toMatchObject({ day: today(), today: true, open: true });
    const cell = (m: string) => g.rows.find((r) => r.module === m)!.cells.at(-1)!;
    // 3 relevés du frigo comptés 2 (2 prévus) + 0 pour le congélateur (1 prévu).
    expect(cell("temperatures")).toEqual({ done: 2, expected: 3 });
    expect(cell("nettoyage")).toEqual({ done: 1, expected: 1 });
    expect(cell("checklists")).toEqual({ done: 0, expected: 0 });
    expect(dailyStatus(cell("temperatures"), true)).toBe("partiel");
    expect(dailyStatus(cell("nettoyage"), true)).toBe("complet");
    expect(dailyStatus({ done: 0, expected: 2 }, true)).toBe("rien");
    expect(dailyStatus({ done: 0, expected: 2 }, false)).toBe("ferme");
    await expect(haccpDailyGrid(B.ctx, est)).rejects.toThrow();
  });
});

describe("traçabilité en rafale", () => {
  it("photo sans produit, complétée ensuite avec la même photo ; une étiquette détaillée ne se « complète » pas", async () => {
    const quick = await recordTrace(
      cuisine,
      { establishmentId: est, productLabel: UNIDENTIFIED_TRACE_LABEL, usage: "ouverture" },
      PNG,
    );
    // C01-079 : complétée plus tard, l'étiquette garde l'heure de la photo.
    const [shot] = await db.select().from(schema.traceLabels).where(eq(schema.traceLabels.id, quick.id));
    const done = await completeTrace(cuisine, quick.id, {
      productLabel: "Crème 35 %",
      usage: "ouverture",
      lotNumber: "C123",
      dlc: "2026-12-05",
    });
    const [neu] = await db.select().from(schema.traceLabels).where(eq(schema.traceLabels.id, done.id));
    expect(neu).toMatchObject({ productLabel: "Crème 35 %", lotNumber: "C123", cancelledAt: null });
    expect(neu!.takenAt).toEqual(shot!.takenAt);
    const photos = await db
      .select()
      .from(schema.traceLabelPhotos)
      .where(eq(schema.traceLabelPhotos.traceLabelId, done.id));
    expect(photos.map((p) => p.size)).toEqual([PNG.length]);
    const [old] = await db.select().from(schema.traceLabels).where(eq(schema.traceLabels.id, quick.id));
    expect(old!.cancelReason).toMatch(/Complétée/);
    await expect(completeTrace(cuisine, quick.id, { productLabel: "X", usage: "ouverture" })).rejects.toThrow(
      /annulée ou déjà complétée/,
    );
    await expect(completeTrace(cuisine, done.id, { productLabel: "X", usage: "ouverture" })).rejects.toThrow(/rafale/);
    await expect(
      completeTrace({ ...A.ctx, role: "viewer" }, done.id, { productLabel: "X", usage: "ouverture" }),
    ).rejects.toThrow(PermissionDeniedError);
    const history = await haccpHistory(cuisine, [est], "tracabilite", period(), "C123");
    expect(history).toHaveLength(1);
  });
});

describe("historique des listes de contrôle (C01-213)", () => {
  it("dit ce qui a été fait pour chaque « Non » et n'annonce « Tout Oui » que si c'est vrai", async () => {
    const t = await saveChecklistTemplate(A.ctx, null, {
      establishmentId: est,
      name: "Contrôle du soir",
      items: ["Sols propres", "Poubelles sorties"],
    });
    const send = (answers: { answer: "oui" | "non" | "na"; comment?: string }[]) =>
      submitChecklist(cuisine, { templateId: t.id, answers });
    await send([{ answer: "oui" }, { answer: "oui" }]);
    await send([{ answer: "oui" }, { answer: "na" }]);
    await send([{ answer: "na" }, { answer: "na" }]);
    await send([{ answer: "non", comment: "Sol relavé et séché" }, { answer: "oui" }]);
    const rows = await haccpHistory(cuisine, [est], "checklists", period(), "soir");
    expect(rows.map((r) => [r.value, r.action, r.conform]).reverse()).toEqual([
      ["Tout « Oui »", null, true],
      ["Aucun « Non »", null, true],
      ["Non évalué", null, null],
      ["1 « Non »", "Sols propres : Sol relavé et séché", false],
    ]);
    // C01-330 : même mot qu'à la saisie, « Non évalué », et pas de « Conforme » quand rien n'a été évalué.
    expect(rows[1]!.detail).toBe("0 oui · 0 non · 2 non évalués");
  });
});
