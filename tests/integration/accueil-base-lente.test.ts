/** Audit 360°, chantier 08, tour 68 : une seule table occupée ne retient ni l'accueil ni la recherche. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { dansLeDelai, LECTURE_ACCUEIL_MS } from "@/lib/delai";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { globalSearch } from "@/lib/services/core/search";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { serviceBriefing } from "@/lib/services/steering/service-briefing";
import { makeTenant, resetTestDatabase } from "./helpers";

const now = new Date("2026-12-23T14:00:00Z");
let ctx: AccessContext, resto: string;

beforeAll(async () => {
  await resetTestDatabase();
  ctx = (await makeTenant("Base lente")).ctx;
  const co = await createCompany(ctx, { legalName: "Fictive SAS" });
  const e = await createEstablishment(ctx, { companyId: co.id, name: "Restaurant fictif" });
  resto = e.id;
});
afterAll(() => pool.end());

/** Garde `table` fermée pendant `faire`, comme une mise à jour en cours. */
async function tableOccupee<T>(table: string, faire: () => Promise<T>) {
  const c = await pool.connect();
  await c.query("begin");
  await c.query(`lock table ${table} in access exclusive mode`);
  const t0 = Date.now();
  try {
    return { r: await faire(), ms: Date.now() - t0 };
  } finally {
    await c.query("rollback");
    c.release();
  }
}
const ASSEZ_VITE = LECTURE_ACCUEIL_MS + 2_500;

describe("une table occupée", () => {
  it("une lecture trop longue échoue à l'heure, une lecture prête passe, une erreur reste la sienne", async () => {
    await expect(dansLeDelai(new Promise(() => {}), 20)).rejects.toThrow("Pas de réponse en 20 ms.");
    await expect(dansLeDelai(Promise.resolve(3), 20)).resolves.toBe(3);
    await expect(dansLeDelai(Promise.reject(new Error("autre")), 20)).rejects.toThrow("autre");
  });

  it("l'accueil s'affiche et nomme le module", async () => {
    const { r, ms } = await tableOccupee("reviews", () => homeTodo(ctx, ["achats", "marketing"], now));
    expect(ms).toBeLessThan(ASSEZ_VITE);
    expect(r.failed).toEqual(["marketing"]);
  }, 40_000);

  it("« Aujourd'hui » garde ses autres tuiles", async () => {
    const { r, ms } = await tableOccupee("shifts", () => serviceBriefing(ctx, ["rh", "achats"], now));
    expect(ms).toBeLessThan(ASSEZ_VITE);
    expect(r.team).toBeNull();
    expect(r.deliveries).toEqual({ today: [], late: 0, unsent: 0 });
  }, 40_000);

  it("la fermeture notée se lit avec sa date, et la journée s'affiche sans elle si elle est illisible", async () => {
    await pool.query(
      `insert into haccp_day_settings (organization_id, establishment_id, closures) values ($1, $2, $3::jsonb)`,
      [ctx.organizationId, resto, JSON.stringify([{ from: "2026-12-21", to: "2027-01-10", label: "Congés" }])],
    );
    const b = await serviceBriefing(ctx, ["rh"], now);
    expect(b.closed).toEqual({ lines: ["Fermé jusqu'au dimanche 10 janvier inclus"], all: true });
    const { r } = await tableOccupee("haccp_day_settings", () => serviceBriefing(ctx, ["rh"], now));
    expect(r.closed).toBeUndefined();
    expect(r.team).toMatchObject({ midi: 0, soir: 0 });
  }, 40_000);

  it("la recherche répond et se dit incomplète", async () => {
    const { r, ms } = await tableOccupee("suppliers", () => globalSearch(ctx, "boucherie", "2026-12-23"));
    expect(ms).toBeLessThan(ASSEZ_VITE);
    expect(r.incomplete).toBe(true);
  }, 40_000);
});
