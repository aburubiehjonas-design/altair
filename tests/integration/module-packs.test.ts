import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ModulePacksError, getModulePacks, setModulePacks } from "@/lib/services/account/module-packs";
import { makeTenant, resetTestDatabase } from "./helpers";

let T: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Packs");
});
afterAll(async () => {
  await pool.end();
});

describe("packs de modules (v0.194)", () => {
  it("un compte existant a les trois packs", async () => {
    expect(await getModulePacks(T.ctx)).toEqual(["haccp", "rh", "achats"]);
  });

  it("la direction choisit ses packs (au moins un), tracé dans l'audit", async () => {
    expect(await setModulePacks(T.ctx, ["achats", "haccp"])).toEqual(["haccp", "achats"]);
    expect(await getModulePacks(T.ctx)).toEqual(["haccp", "achats"]);
    await expect(setModulePacks(T.ctx, [])).rejects.toBeInstanceOf(ModulePacksError);
    await expect(setModulePacks(T.ctx, ["pilotage"])).rejects.toBeInstanceOf(ModulePacksError);
    expect(await setModulePacks(T.ctx, ["finance", "haccp"])).toEqual(["haccp", "finance"]);
    // C07-095 : page ouverte avec Finance et HACCP ; une collègue ajoute RH, puis cette page retire Finance et ajoute Achats.
    await setModulePacks(T.ctx, ["finance", "haccp", "rh"]);
    expect(await setModulePacks(T.ctx, ["achats", "haccp"], undefined, ["finance", "haccp"])).toEqual([
      "haccp",
      "rh",
      "achats",
    ]);
    await setModulePacks(T.ctx, ["achats", "haccp"]);
    const [a] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, T.ctx.organizationId),
          eq(schema.auditLog.action, "organization.module_packs"),
        ),
      );
    expect(a).toMatchObject({ before: { packs: ["haccp", "rh", "achats"] }, after: { packs: ["haccp", "achats"] } });
  });

  it("un salarié ne change pas les packs", async () => {
    await expect(setModulePacks({ ...T.ctx, role: "staff" }, ["rh"])).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});
