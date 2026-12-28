import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveCoolingMethod } from "@/lib/services/haccp/haccp-cooling";
import { refuserHomonyme } from "@/lib/services/haccp/haccp-homonymes";
import { archiveChecklistTemplate, saveChecklistTemplate } from "@/lib/services/haccp/haccp-listes-controle";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { addThermometer } from "@/lib/services/haccp/haccp-thermometers";
import { makeTenant, resetTestDatabase } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let A: T, B: T, est: string, est2: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Homonymes A");
  B = await makeTenant("Homonymes B");
  const c = await createCompany(A.ctx, { legalName: "SARL fictive" });
  est = (await createEstablishment(A.ctx, { companyId: c.id, name: "Un" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: c.id, name: "Deux" })).id;
});
afterAll(() => pool.end());

it("thermomètre, zone, liste et méthode : le même nom est refusé, pas ailleurs (tour 160)", async () => {
  await addThermometer(A.ctx, { establishmentId: est, name: "Sonde cuisine" });
  await saveZone(A.ctx, null, { establishmentId: est, name: "Sonde cuisine" });
  const l = await saveChecklistTemplate(A.ctx, null, { establishmentId: est, name: "Sonde cuisine", items: ["Un"] });
  await saveCoolingMethod(A.ctx, { establishmentId: est, name: "Sonde cuisine", method: "bain_glace" });
  for (const quoi of ["thermometre", "zone", "liste", "methode"] as const) {
    const a = { quoi, establishmentId: est, name: " SONDE  cuisine" };
    await expect(refuserHomonyme(A.ctx, a), quoi).rejects.toThrow(/« Sonde cuisine » existe déjà/);
    await refuserHomonyme(A.ctx, { ...a, name: "Sonde cuisine 2" });
    await refuserHomonyme(A.ctx, { ...a, establishmentId: est2 });
    await expect(refuserHomonyme(B.ctx, a), quoi).rejects.toThrow(/^(?!.*existe déjà)/);
    await expect(refuserHomonyme({ ...A.ctx, role: "viewer" }, a)).rejects.toThrow();
  }
  await archiveChecklistTemplate(A.ctx, l.id, true);
  await refuserHomonyme(A.ctx, { quoi: "liste", establishmentId: est, name: "Sonde cuisine" });
});

it("poste de nettoyage : même zone et même fréquence seulement", async () => {
  const z = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
  const autre = await saveZone(A.ctx, null, { establishmentId: est, name: "Bar" });
  await saveCleaningTask(A.ctx, null, { zoneId: z.id, name: "Four", frequency: "jour" });
  const a = { quoi: "poste" as const, zoneId: z.id, frequency: "jour", name: "four" };
  await expect(refuserHomonyme(A.ctx, a)).rejects.toThrow(/dans cette zone, à la même fréquence/);
  await refuserHomonyme(A.ctx, { ...a, frequency: "semaine" });
  await refuserHomonyme(A.ctx, { ...a, zoneId: autre.id });
  await expect(refuserHomonyme(B.ctx, a)).rejects.toThrow(/Zone introuvable/);
});
