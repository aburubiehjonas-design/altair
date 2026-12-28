/** Audit 360°, chantier 06, tour 65 : mise en place d'un restaurant neuf (C06-190, C06-191). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COMMON_EQUIPMENT, missingCommon } from "@/lib/maintenance/starter";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addSafetyDevices, deviceLocations } from "@/lib/services/administratif/administratif-registre-equipements";
import { safetyRegister } from "@/lib/services/administratif/administratif-registre";
import { equipmentRegister } from "@/lib/services/compliance/maintenance";
import { addStarterEquipment } from "@/lib/services/haccp/haccp-materiel";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = "2026-12-26";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const equipment = async () => (await equipmentRegister(A.ctx, est)).map((r) => r.equipment);
const devices = async () => (await safetyRegister(A.ctx, est, T)).devices;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("MiseEnPlace");
  B = await makeTenant("MiseEnPlaceVoisin");
  const co = await createCompany(A.ctx, { legalName: "Neuf SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("restaurant neuf", () => {
  it("C06-190 : équipements courants ajoutés ensemble, sans relevé de température demandé", async () => {
    const pick = (codes: string[]) =>
      COMMON_EQUIPMENT.filter((c) => codes.includes(c.code)).map((c) => ({ ...c, kind: c.code }));
    await expect(addStarterEquipment(B.ctx, est, pick(["four"]))).rejects.toThrow();
    // Un type inconnu annule tout l'envoi.
    await expect(
      addStarterEquipment(A.ctx, est, [...pick(["four"]), { name: "X", kind: "inconnu", location: "" }]),
    ).rejects.toThrow();
    expect(await equipment()).toEqual([]);
    await addStarterEquipment(A.ctx, est, [
      ...pick(["four", "hotte"]),
      { name: "Frigo", kind: "refrigerateur", location: "" },
    ]);
    const rows = await equipment();
    expect(Object.fromEntries(rows.map((e) => [e.name, e.tempTracked]))).toEqual({
      Four: false,
      Hotte: false,
      Frigo: true,
    });
    const left = missingCommon(rows).map((c) => c.code);
    expect(left).toHaveLength(COMMON_EQUIPMENT.length - 2);
    expect(left).not.toContain("four");
  });

  it("C06-191 : un moyen de secours par emplacement, tous ou aucun", async () => {
    expect(deviceLocations(" Cuisine \r\n\nSalle\nCuisine")).toEqual(["Cuisine", "Salle"]);
    const o = { establishmentId: est, kind: "extincteur" as const, detail: "Eau 6 litres" };
    await expect(addSafetyDevices(A.ctx, o, [])).rejects.toThrow(/au moins un emplacement/);
    await expect(addSafetyDevices(A.ctx, o, ["Cuisine", "x"])).rejects.toThrow();
    await expect(
      addSafetyDevices(
        A.ctx,
        o,
        Array.from({ length: 51 }, (_, i) => `Zone ${i}`),
      ),
    ).rejects.toThrow(/50/);
    await expect(addSafetyDevices(B.ctx, o, ["Cuisine"])).rejects.toThrow();
    expect(await devices()).toEqual([]);
    await addSafetyDevices(A.ctx, o, ["Cuisine", "Salle"]);
    expect((await devices()).map((d) => [d.location, d.detail]).sort()).toEqual([
      ["Cuisine", "Eau 6 litres"],
      ["Salle", "Eau 6 litres"],
    ]);
  });
});
