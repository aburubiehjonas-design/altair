import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  applyDashboardPreset,
  getDashboardLayout,
  resetDashboardLayout,
  saveDashboardLayout,
} from "@/lib/services/steering/dashboard-layout";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tableau");
});
afterAll(async () => {
  await pool.end();
});

describe("disposition du centre de commande", () => {
  it("par fonction, personnalisée, remise à zéro ; propre à chaque personne", async () => {
    expect((await getDashboardLayout(A.ctx)).saved).toBe(false);
    await applyDashboardPreset(A.ctx, "exploitation");
    let l = await getDashboardLayout(A.ctx);
    expect(l.preset).toBe("exploitation");
    expect(l.blocks[0]).toEqual({ key: "reservations", visible: true });
    await saveDashboardLayout(A.ctx, [
      { key: "avis", visible: true, rank: 2 },
      { key: "equipe", visible: true, rank: 1 },
      { key: "banque", visible: false, rank: 3 },
    ]);
    l = await getDashboardLayout(A.ctx);
    expect(l.preset).toBe("perso");
    expect(l.blocks.slice(0, 3)).toEqual([
      { key: "equipe", visible: true },
      { key: "avis", visible: true },
      { key: "banque", visible: false },
    ]);
    expect(l.blocks.find((b) => b.key === "alertes")!.visible).toBe(false);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "dashboard.layout")),
      );
    expect(audit).toBeTruthy();
    await expect(applyDashboardPreset(A.ctx, "pirate")).rejects.toThrow("inconnue");
    await expect(applyDashboardPreset({ ...A.ctx, role: "staff" }, "finance")).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    // Un comptable ne voit pas le bloc Réservations, même s'il l'a choisi.
    expect((await getDashboardLayout({ ...A.ctx, role: "accountant" })).allowed("reservations")).toBe(false);
    await resetDashboardLayout(A.ctx);
    expect((await getDashboardLayout(A.ctx)).preset).toBe("direction"); // UX-003 : retour à la fonction proposée pour le rôle
  });
});
