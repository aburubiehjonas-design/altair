import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { addStarterEquipment, listEquipment, saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { addHygieneProof } from "@/lib/services/haccp/haccp-personnel";
import { haccpStarterFacts } from "@/lib/services/haccp/haccp-starter";
import { STARTER_EQUIPMENT, starterNeeded, starterSteps } from "@/lib/haccp/starter";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (HACCP-002, audit v0.410).
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Demarrage");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Démarrage SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Neuf" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "L'Autre" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("HACCP › Pour démarrer", () => {
  it("compte neuf : rien n'est coché, la liste s'affiche (pas « Tout est à jour »)", async () => {
    const f = await haccpStarterFacts(A.ctx, est);
    expect(f).toEqual({ equipment: 0, cleaningTasks: 0, staff: 0, trained: false, devices: 0, readings: 0 });
    expect(starterNeeded(f)).toBe(true);
    expect(starterSteps(f).filter((s) => s.done)).toHaveLength(0);
  });

  it("équipements cochés : tous ajoutés, ou aucun si l'un est refusé (C01-139)", async () => {
    const [un, deux] = STARTER_EQUIPMENT;
    await expect(addStarterEquipment(A.ctx, est2, [un!, { ...deux!, name: "" }])).rejects.toThrow();
    expect(await listEquipment(A.ctx, [est2])).toHaveLength(0);
    await expect(addStarterEquipment(B.ctx, est2, [un!])).rejects.toThrow();
    await addStarterEquipment(A.ctx, est2, [un!, deux!]);
    expect((await listEquipment(A.ctx, [est2])).map((e) => e.name)).toEqual([un!.name, deux!.name]);
  });

  it("chaque étape se coche toute seule d'après ce qui est enregistré, puis la liste disparaît", async () => {
    const frigo = (
      await saveEquipment(A.ctx, null, {
        establishmentId: est,
        name: "Frigo",
        kind: "refrigerateur",
        tempMin: "0",
        tempMax: "4",
        readingsPerDay: 2,
      })
    ).id;
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
    await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name: "Plan de travail", frequency: "jour" });
    let f = await haccpStarterFacts(A.ctx, est);
    expect(f).toMatchObject({ equipment: 1, cleaningTasks: 1, readings: 0 });
    expect(starterNeeded(f)).toBe(true);
    await recordTemperatures(A.ctx, {
      establishmentId: est,
      entries: [{ equipmentId: frigo, temperature: "3", clientRef: "0f6c2a7e-4d1b-4c55-9a1e-7b3c2d1e0a01" }],
    });
    const emp = (
      await createEmployee(A.ctx, { establishmentId: est, team: "Cuisine", firstName: "Nora", birthName: "Petit" })
    ).id;
    await addHygieneProof(
      A.ctx,
      { establishmentId: est, employeeId: emp, proof: "formation_14h", doneOn: "2025-03-10", renewYears: 0 },
      null,
    );
    f = await haccpStarterFacts(A.ctx, est);
    expect(f).toMatchObject({ equipment: 1, cleaningTasks: 1, readings: 1, staff: 1, trained: true, devices: 0 });
    // La tablette est proposée mais ne garde pas la liste ouverte.
    expect(starterNeeded(f)).toBe(false);
  });

  it("chaque établissement a sa propre liste, et une autre organisation n'y a pas accès", async () => {
    expect(starterNeeded(await haccpStarterFacts(A.ctx, est2))).toBe(true);
    await expect(haccpStarterFacts(B.ctx, est)).rejects.toThrow();
  });
});
