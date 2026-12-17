import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  DEDUP_MINUTES,
  isSensitive,
  listSensitiveViews,
  recordSensitiveView,
} from "@/lib/services/compliance/sensitive-views";
import { makeTenant, resetTestDatabase } from "./helpers";

// Journal des consultations sensibles (ADR-182). Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const T0 = new Date("2026-12-01T09:00:00Z");
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Direction");
  B = await makeTenant("Voisin");
});
afterAll(async () => {
  await pool.end();
});

describe("journal des consultations sensibles", () => {
  it("seules les pages protégées par un droit sensible sont tracées", async () => {
    expect(isSensitive("finance.view")).toBe(true);
    expect(isSensitive("team.sensitive")).toBe(true);
    expect(isSensitive("haccp.view")).toBe(false);
    expect(await recordSensitiveView(A.ctx, "haccp.view", "/haccp", db, T0)).toBe(false);
  });

  it("une ligne par personne et par page et par heure, paramètres d'adresse retirés", async () => {
    expect(await recordSensitiveView(A.ctx, "finance.view", "/finance/resultat?periode=mois", db, T0)).toBe(true);
    expect(
      await recordSensitiveView(A.ctx, "finance.view", "/finance/resultat", db, new Date(T0.getTime() + 10 * 60_000)),
    ).toBe(false);
    expect(await recordSensitiveView(A.ctx, "team.sensitive", "/equipe/salaries", db, T0)).toBe(true);
    expect(
      await recordSensitiveView(
        A.ctx,
        "finance.view",
        "/finance/resultat",
        db,
        new Date(T0.getTime() + (DEDUP_MINUTES + 1) * 60_000),
      ),
    ).toBe(true);
    const list = await listSensitiveViews(A.ctx);
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({ area: "Finances et résultats", path: "/finance/resultat", who: "Direction" });
  });

  it("lecture réservée au journal d'audit, organisation par organisation", async () => {
    await expect(listSensitiveViews({ ...A.ctx, role: "staff" })).rejects.toThrow(PermissionDeniedError);
    expect(await listSensitiveViews(B.ctx)).toHaveLength(0);
    const all = await db.select().from(schema.sensitiveViews);
    expect(all.every((v) => v.organizationId === A.org.id)).toBe(true);
  });
});
