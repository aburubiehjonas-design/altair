/** IA.LTAIR : un danger écrit dans une autre langue reçoit la consigne, d'abord dans cette langue (chantier 17, tour 204). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let T: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Langues");
});
afterAll(() => pool.end());

it.each([
  ["fire in the kitchen", "Fire: call 18", "Jamais d'eau sur de l'huile en feu"],
  ["厨房着火了", "请拨打 18", "Jamais d'eau sur de l'huile en feu"],
  ["me he quemado la mano", "Quemadura", "Refroidissez"],
  ["زميلي لا يتنفس", "اتصل الآن", "15"],
  ["call an ambulance", "Call 15 or 112", "15"],
])("« %s »", async (q, dit, fr) => {
  const { blocs } = await repondre(T.ctx, q, vue, null, new Date("2026-12-29T11:00:00Z"));
  expect(blocs[0]!.texte).toContain(dit);
  expect(blocs.map((b) => b.texte).join(" ")).toContain(fr);
});
