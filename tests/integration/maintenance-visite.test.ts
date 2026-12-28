/** Audit 360°, chantier 06, tour 63 : un passage pour plusieurs équipements (C06-187). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { equipmentRegister, saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { otherEquipment, recordVisit } from "@/lib/services/compliance/maintenance-visite";
import { visitMessage } from "@/lib/maintenance/visit";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { makeTenant, resetTestDatabase } from "./helpers";

const now = new Date("2026-12-23T10:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, fridge: string, cold: string, elsewhere: string;
const visit = (o = {}) => ({
  equipmentId: fridge,
  performedOn: "2026-12-20",
  kind: "preventive" as const,
  provider: "Froid Fictif",
  description: "Nettoyage du condenseur",
  ...o,
});
const rowsOf = (id: string) =>
  db.select().from(schema.maintenanceInterventions).where(eq(schema.maintenanceInterventions.equipmentId, id));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Passage");
  B = await makeTenant("PassageVoisin");
  const co = await createCompany(A.ctx, { legalName: "Passage SAS" });
  const place = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  est = await place("Bistrot Fictif");
  const other = await place("Annexe Fictive");
  const add = async (establishmentId: string, name: string) =>
    (await saveEquipment(A.ctx, null, { establishmentId, name, kind: "four", location: "", tempTracked: false })).id;
  [fridge, cold, elsewhere] = [await add(est, "Vitrine"), await add(est, "Saladette"), await add(other, "Four annexe")];
  await saveEquipmentDetails(A.ctx, cold, { serviceEveryMonths: "6" });
});
afterAll(async () => {
  await pool.end();
});

describe("un passage, plusieurs équipements (C06-187)", () => {
  it("les autres équipements du restaurant sont proposés, jamais ceux d'un autre", async () => {
    expect((await otherEquipment(A.ctx, est, fridge)).map((e) => e.name)).toEqual(["Saladette"]);
    await expect(otherEquipment(B.ctx, est, fridge)).rejects.toThrow();
  });

  it("tout ou rien si un équipement coché n'est pas du restaurant", async () => {
    await expect(recordVisit(A.ctx, visit(), [cold, elsewhere], now)).rejects.toThrow(/plus en service/);
    await expect(recordVisit(A.ctx, visit(), ["pas-un-id"], now)).rejects.toThrow(/plus en service/);
    await expect(recordVisit(B.ctx, visit(), [cold], now)).rejects.toThrow();
    expect([...(await rowsOf(fridge)), ...(await rowsOf(cold))]).toEqual([]);
  });

  it("une intervention chacun, le coût compté une seule fois, chacun sa périodicité", async () => {
    const o = visit({ costHt: "240", invoiceRef: "F-12" });
    expect(await recordVisit(A.ctx, o, [cold, fridge, cold], now)).toHaveLength(2);
    const [second] = await rowsOf(cold);
    expect(second).toMatchObject({ provider: "Froid Fictif", costHt: null, invoiceRef: null });
    const register = await equipmentRegister(A.ctx, est, now);
    expect(register.find((r) => r.equipment.id === cold)!.nextDue).toBe("2027-06-20");
    expect(register.find((r) => r.equipment.id === fridge)!.cost12Ht).toBe("240.00");
    // Même envoi reçu deux fois : rien de plus.
    await recordVisit(A.ctx, o, [cold], now);
    expect(await rowsOf(cold)).toHaveLength(1);
  });

  it("première périodicité donnée avec la visite, celle d'une fiche jamais remplacée (C06-188)", async () => {
    const lone = (
      await saveEquipment(A.ctx, null, {
        establishmentId: est,
        name: "Friteuse",
        kind: "four",
        location: "",
        tempTracked: false,
      })
    ).id;
    const every = async (id: string) =>
      (await equipmentRegister(A.ctx, est, now)).find((r) => r.equipment.id === id)!.equipment.serviceEveryMonths;
    const o = visit({ equipmentId: lone, performedOn: "2026-12-21" });
    // Une réparation ne crée pas de rythme ; un nombre faux est refusé sans rien écrire.
    await recordVisit(A.ctx, { ...o, kind: "curative" }, [], now, db, "3");
    expect(await every(lone)).toBeNull();
    await expect(recordVisit(A.ctx, o, [], now, db, "80")).rejects.toThrow(/1 à 60 mois/);
    await expect(recordVisit(B.ctx, o, [], now, db, "3")).rejects.toThrow();
    await expect(recordVisit(A.ctx, o, [elsewhere], now, db, "3")).rejects.toThrow(/plus en service/);
    expect(await every(lone)).toBeNull();
    const rows = await recordVisit(A.ctx, o, [cold], now, db, "3");
    expect(rows.map((r) => r.nextDueOn)).toEqual(["2027-03-21", "2027-06-21"]);
    expect([await every(lone), await every(cold)]).toEqual([3, 6]);
  });

  it("le message dit quand aucun prochain entretien n'est prévu", () => {
    const [with_, without] = [
      { kind: "preventive", nextDueOn: "2027-03-21" },
      { kind: "preventive", nextDueOn: null },
    ];
    expect(visitMessage([with_], "2026-12-21")).toContain("le 21/03/2027");
    expect(visitMessage([without])).toContain("Aucun prochain entretien prévu");
    expect(visitMessage([{ kind: "curative", nextDueOn: null }])).toBe("Intervention enregistrée.");
    expect(visitMessage([with_, without, without], "2026-12-21")).toMatch(
      /3 équipements\. Aucun prochain entretien prévu pour 2/,
    );
    expect(visitMessage([with_, with_], "2026-12-21")).toBe("Passage noté pour 2 équipements.");
  });
});
