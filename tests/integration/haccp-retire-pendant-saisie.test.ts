import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { archiveCleaning, saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import {
  countCleaningRecords,
  listCleaningRecords,
  recordCleaning,
} from "@/lib/services/haccp/haccp-nettoyage-releves";
import { serviceDay } from "@/lib/haccp/service-time";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, autre: string;

const frigo = async (establishmentId: string, name: string) =>
  (await saveEquipment(A.ctx, null, { establishmentId, name, kind: "refrigerateur", tempMin: "0", tempMax: "4" })).id;
const poste = async (zoneId: string, name: string) =>
  (await saveCleaningTask(A.ctx, null, { zoneId, name, frequency: "jour" })).id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Retrait");
  const co = await createCompany(A.ctx, { legalName: "Retrait SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cuisine" })).id;
  autre = (await createEstablishment(A.ctx, { companyId: co.id, name: "Annexe" })).id;
});
afterAll(async () => {
  await pool.end();
});

/** Appli HACCP, tour 23 : le responsable retire un équipement ou un poste pendant que l'équipe remplit l'écran. */
describe("retrait pendant une saisie en ligne", () => {
  it("la tournée est enregistrée sans le frigo retiré, qui est nommé", async () => {
    const [bar, cave, annexe] = [await frigo(est, "Bar"), await frigo(est, "Cave"), await frigo(autre, "Annexe")];
    await db.update(schema.equipment).set({ archivedAt: new Date() }).where(eq(schema.equipment.id, bar));
    const releve = (...ids: string[]) =>
      recordTemperatures(A.ctx, {
        establishmentId: est,
        entries: ids.map((equipmentId) => ({ equipmentId, temperature: "3" })),
      });
    expect(await releve(bar, cave)).toMatchObject({ count: 1, refused: [{ reason: "« Bar » n'est plus suivi" }] });
    await expect(releve(bar)).rejects.toThrow("« Bar » n'est plus suivi : aucun relevé à enregistrer.");
    await expect(releve(cave, annexe)).rejects.toThrow(/introuvable ou archivé/);
  });

  it("C01-397 : un poste ou une zone retirés du plan ne se modifient plus en silence depuis une page restée ouverte", async () => {
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Plonge" });
    const evier = await poste(zone.id, "Évier");
    const renommer = () => saveCleaningTask(A.ctx, evier, { zoneId: zone.id, name: "Évier double", frequency: "jour" });
    await archiveCleaning(A.ctx, "task", evier, true);
    await expect(renommer()).rejects.toThrow(/poste a été retiré du plan/);
    await archiveCleaning(A.ctx, "task", evier, false);
    expect((await renommer()).name).toBe("Évier double");
    await archiveCleaning(A.ctx, "zone", zone.id, true);
    await expect(saveZone(A.ctx, zone.id, { establishmentId: est, name: "Laverie" })).rejects.toThrow(
      /zone a été retirée du plan/,
    );
  });

  it("les postes nettoyés sont enregistrés sans celui retiré du plan", async () => {
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
    const zoneAnnexe = await saveZone(A.ctx, null, { establishmentId: autre, name: "Annexe" });
    const [sols, hotte] = [await poste(zone.id, "Sols"), await poste(zone.id, "Hotte")];
    const annexe = await poste(zoneAnnexe.id, "Sols annexe");
    await archiveCleaning(A.ctx, "task", hotte, true);
    let noms: string[] = [];
    const auRetrait = (n: string[]) => {
      noms = n;
    };
    await expect(recordCleaning(A.ctx, { establishmentId: est, taskIds: [sols, annexe] })).rejects.toThrow(
      /introuvable/,
    );
    await expect(recordCleaning(A.ctx, { establishmentId: est, taskIds: [hotte] })).rejects.toThrow(/archivé/);
    expect(await recordCleaning(A.ctx, { establishmentId: est, taskIds: [sols, hotte], auRetrait })).toBe(1);
    expect(noms).toEqual(["Hotte"]);
  });

  it("C01-373 : un poste validé entre-temps par un collègue est nommé, pas compté deux fois", async () => {
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Plonge" });
    const [bac, evier] = [await poste(zone.id, "Bac"), await poste(zone.id, "Évier")];
    let faits: string[] = [];
    const dejaFaits = (n: string[]) => {
      faits = n;
    };
    expect(await recordCleaning(A.ctx, { establishmentId: est, taskIds: [bac], dejaFaits })).toBe(1);
    expect(faits).toEqual([]);
    expect(await recordCleaning(A.ctx, { establishmentId: est, taskIds: [bac, evier], dejaFaits })).toBe(1);
    expect(faits).toEqual(["Bac"]);
  });

  it("tour 243 : une très grande cuisine valide plus de 200 postes et de relevés d'un coup", async () => {
    const org = A.ctx.organizationId,
      createdBy = A.ctx.userId;
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Grande salle" });
    const n = Array.from({ length: 230 }, (_, i) => i + 1);
    const postes = await db
      .insert(schema.cleaningTasks)
      .values(n.map((i) => ({ organizationId: org, zoneId: zone.id, name: `Table ${i}`, frequency: "jour" })))
      .returning();
    const frigos = await db
      .insert(schema.equipment)
      .values(
        n.map((i) => ({
          organizationId: org,
          establishmentId: est,
          name: `Vitrine ${i}`,
          kind: "refrigerateur" as const,
          tempMin: "0",
          tempMax: "4",
          createdBy,
        })),
      )
      .returning();
    expect(await recordCleaning(A.ctx, { establishmentId: est, taskIds: postes.map((t) => t.id) })).toBe(230);
    // Tour 245 : l'historique se lit par pages, sans ligne perdue ni répétée (toutes ont la même heure).
    const jour = serviceDay(new Date());
    const periode = { from: jour, to: jour };
    const total = await countCleaningRecords(A.ctx, est, periode);
    expect(total).toBeGreaterThanOrEqual(230);
    const vues = new Set<string>();
    for (let debut = 0; debut < total; debut += 50)
      for (const l of await listCleaningRecords(A.ctx, [est], periode, undefined, 50, debut)) vues.add(l.record.id);
    expect(vues.size).toBe(total);
    const entries = frigos.map((q) => ({ equipmentId: q.id, temperature: "3" }));
    expect(await recordTemperatures(A.ctx, { establishmentId: est, entries })).toMatchObject({ count: 230 });
  });
});
