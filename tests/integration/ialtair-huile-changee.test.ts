/** Un contrôle d'huile refusé, puis l'huile changée : la réponse d'IA.LTAIR suit ce qui est écrit (tour 126, C01-497). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { recordOilCheck } from "@/lib/services/haccp/haccp-huiles";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, bac: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Friture");
  const co = await createCompany(A.ctx, { legalName: "Friture SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Friterie" })).id;
  bac = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Bac 1",
      kind: "friteuse",
      tempMin: null,
      tempMax: "180",
    } as never)
  ).id;
});
afterAll(() => pool.end());

it("à changer, changée depuis, ou seulement trop chaude", async () => {
  const noter = (valeurs: { temperature?: string; polarPct?: string; correctiveAction: string }) =>
    recordOilCheck(A.ctx, { establishmentId: est, equipmentId: bac, kind: "controle", ...valeurs });
  const lire = async () => (await repondre(A.ctx, "Quand changer l'huile ?", vue, null, new Date())).blocs[0]!.texte;
  await noter({ polarPct: "28", correctiveAction: "Huile à changer ce soir" });
  expect(await lire()).toContain("L'huile est à changer : dernier contrôle non conforme pour Bac 1.");
  await noter({ polarPct: "28", correctiveAction: "Huile changée tout de suite" });
  expect(await lire()).toContain("l'huile a été changée ensuite");
  await noter({ temperature: "195", correctiveAction: "Thermostat baissé" });
  expect(await lire()).toContain("baissez le thermostat");
  await noter({ polarPct: "28", correctiveAction: "Huile à changer ce soir" });
  expect(await lire()).toContain("L'huile est à changer");
});
