import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { navFavorites, toggleNavFavorite } from "@/lib/services/account";
import { MAX_FAVORITES, MENU_CATEGORIES } from "@/lib/shell/menu";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => { await resetTestDatabase(); A = await makeTenant("Favoris"); B = await makeTenant("Autre"); });
afterAll(async () => { await pool.end(); });

describe("favoris du menu, mémorisés par compte (V2 § 2)", () => {
  it("ajout, retrait, refus d'une entrée inconnue, plafond, audit ; propres à chaque compte", async () => {
    expect(await navFavorites(A.ctx.userId)).toEqual([]);
    expect(await toggleNavFavorite(A.ctx, "stocks")).toEqual(["stocks"]);
    expect(await toggleNavFavorite(A.ctx, "planning")).toEqual(["stocks", "planning"]);
    expect(await toggleNavFavorite(A.ctx, "stocks")).toEqual(["planning"]);
    expect(await navFavorites(A.ctx.userId)).toEqual(["planning"]);
    expect(await navFavorites(B.ctx.userId)).toEqual([]);
    await expect(toggleNavFavorite(A.ctx, "pas-une-entree")).rejects.toThrow(/inconnue/);
    const ids = MENU_CATEGORIES.flatMap((c) => c.entries.map((e) => e.id)).filter((x) => x !== "planning");
    for (const id of ids.slice(0, MAX_FAVORITES - 1)) await toggleNavFavorite(A.ctx, id);
    await expect(toggleNavFavorite(A.ctx, ids[MAX_FAVORITES]!)).rejects.toThrow(/favoris au plus/);
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "user.nav_favorite_removed")));
    expect(audit.map((a) => (a.after as { id: string }).id)).toEqual(["stocks"]);
  });
});
