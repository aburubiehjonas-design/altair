import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { archiveCoolingMethod, saveCoolingMethod } from "@/lib/services/haccp/haccp-cooling";
import { refuserHomonyme } from "@/lib/services/haccp/haccp-homonymes";
import { archiveChecklistTemplate, saveChecklistTemplate } from "@/lib/services/haccp/haccp-listes-controle";
import { archiveCleaning, saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { saveEquipment, setEquipmentArchived } from "@/lib/services/haccp/haccp-materiel";
import { addThermometer, restoreThermometer, retireThermometer } from "@/lib/services/haccp/haccp-thermometers";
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

it("C11-167 : retiré puis ajouté de nouveau, l'ancien ne revient pas en double", async () => {
  const name = "Doublon";
  const e = { establishmentId: est, name };
  const refus = /« Doublon » a été ajouté de nouveau.*retirez-le d'abord/;
  const cas = {
    thermometre: {
      cree: () => addThermometer(A.ctx, e),
      retire: (id: string) => retireThermometer(A.ctx, id),
      remet: (id: string) => restoreThermometer(A.ctx, id),
    },
    zone: {
      cree: () => saveZone(A.ctx, null, e),
      retire: (id: string) => archiveCleaning(A.ctx, "zone", id, true),
      remet: (id: string) => archiveCleaning(A.ctx, "zone", id, false),
    },
    liste: {
      cree: () => saveChecklistTemplate(A.ctx, null, { ...e, items: ["Un"] }),
      retire: (id: string) => archiveChecklistTemplate(A.ctx, id, true),
      remet: (id: string) => archiveChecklistTemplate(A.ctx, id, false),
    },
    methode: {
      cree: () => saveCoolingMethod(A.ctx, { ...e, method: "bain_glace" }),
      retire: (id: string) => archiveCoolingMethod(A.ctx, id, true),
      remet: (id: string) => archiveCoolingMethod(A.ctx, id, false),
    },
  };
  for (const [quoi, c] of Object.entries(cas)) {
    const ancien = (await c.cree()).id;
    await c.retire(ancien);
    const neuf = (await c.cree()).id;
    await expect(c.remet(ancien), quoi).rejects.toThrow(refus);
    // Déjà en service : toucher deux fois « Remettre » ne dit rien de faux.
    await c.remet(neuf);
    await c.retire(neuf);
    await c.remet(ancien);
  }
  const z = await saveZone(A.ctx, null, { establishmentId: est, name: "Plonge" });
  const poste = () => saveCleaningTask(A.ctx, null, { zoneId: z.id, name, frequency: "jour" });
  const p = await poste();
  await archiveCleaning(A.ctx, "task", p.id, true);
  await poste();
  await expect(archiveCleaning(A.ctx, "task", p.id, false)).rejects.toThrow(refus);
});

it("C11-168 : équipement retiré puis ajouté de nouveau au même endroit, l'ancien ne revient pas en double", async () => {
  const cree = (location: string) =>
    saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo doublon",
      kind: "refrigerateur",
      location,
      tempTracked: true,
      tempMin: "0",
      tempMax: "4",
      readingsPerDay: "2",
      foodCategory: null,
      thresholdReason: "",
    });
  const [cuisine, bar] = [await cree("Cuisine"), await cree("Bar")];
  await setEquipmentArchived(A.ctx, cuisine.id, true);
  await setEquipmentArchived(A.ctx, cuisine.id, false);
  await setEquipmentArchived(A.ctx, cuisine.id, true);
  const neuf = await cree("Cuisine");
  await expect(setEquipmentArchived(A.ctx, cuisine.id, false)).rejects.toThrow(/sert déjà : retirez-le d'abord/);
  await setEquipmentArchived(A.ctx, neuf.id, true);
  await setEquipmentArchived(A.ctx, cuisine.id, false);
  expect(bar.id).not.toBe(cuisine.id);
});

it("C01-611 : page restée ouverte, ce qui a été retiré ne se modifie plus en disant « enregistré »", async () => {
  const frigo = {
    establishmentId: est,
    name: "Frigo retiré",
    kind: "refrigerateur" as const,
    location: "",
    tempTracked: true,
    tempMin: "0",
    tempMax: "4",
    readingsPerDay: "2",
    foodCategory: null,
    thresholdReason: "",
  };
  const e = await saveEquipment(A.ctx, null, frigo);
  await setEquipmentArchived(A.ctx, e.id, true);
  await expect(saveEquipment(A.ctx, e.id, { ...frigo, name: "Autre" })).rejects.toThrow(/a été retiré : réactivez-le/);
  await setEquipmentArchived(A.ctx, e.id, false);
  expect((await saveEquipment(A.ctx, e.id, { ...frigo, name: "Autre" })).name).toBe("Autre");

  const liste = { establishmentId: est, name: "Liste retirée", items: ["Un"] };
  const l = await saveChecklistTemplate(A.ctx, null, liste);
  await archiveChecklistTemplate(A.ctx, l.id, true);
  await expect(saveChecklistTemplate(A.ctx, l.id, liste)).rejects.toThrow(/a été archivée : réactivez-la/);

  const methode = { establishmentId: est, name: "Méthode retirée", method: "bain_glace" as const };
  const m = await saveCoolingMethod(A.ctx, methode);
  await archiveCoolingMethod(A.ctx, m.id, true);
  await expect(saveCoolingMethod(A.ctx, { ...methode, id: m.id })).rejects.toThrow(/retirée de la liste : remettez-la/);
});
