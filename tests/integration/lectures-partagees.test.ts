/**
 * Audit 360°, chantier 08, tour 63 (C08-220) : restaurants et modules sont lus une fois par affichage, sans jamais mélanger
 * deux périmètres. Données fictives.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** `cache` de React, un seul affichage à la fois : `nouvelAffichage` vide ce qui a été gardé, comme une nouvelle page. */
const { nouvelAffichage, cache } = vi.hoisted(() => {
  let garde = new Map<unknown, Map<string, unknown>>();
  return {
    nouvelAffichage: () => (garde = new Map()),
    cache:
      (f: (...a: unknown[]) => unknown) =>
      (...a: unknown[]) => {
        const own = garde.get(f) ?? new Map<string, unknown>(),
          k = a.map(String).join("|");
        garde.set(f, own);
        if (!own.has(k)) own.set(k, f(...a));
        return own.get(k);
      },
  };
});
vi.mock("react", async (vrai) => ({ ...(await vrai<typeof import("react")>()), cache }));

import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment, listEstablishments } from "@/lib/services/account/structure";
import { getModulePacks, setModulePacks } from "@/lib/services/account/module-packs";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A;
let e1: string, e2: string;
const names = async (ctx: typeof A.ctx) => (await listEstablishments(ctx)).map((r) => r.e.name);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("A");
  B = await makeTenant("B");
  const c = await createCompany(A.ctx, { legalName: "A SAS" });
  e1 = (await createEstablishment(A.ctx, { name: "Salle", companyId: c.id })).id;
  e2 = (await createEstablishment(A.ctx, { name: "Terrasse", companyId: c.id })).id;
});
beforeEach(() => void nouvelAffichage());
afterAll(async () => {
  await pool.end();
});

describe("lectures partagées dans un affichage", () => {
  it("les restaurants ne sont lus qu'une fois, puis relus à la page suivante", async () => {
    const E = schema.establishments;
    expect(await names(A.ctx)).toEqual(["Salle", "Terrasse"]);
    await db.update(E).set({ name: "Véranda" }).where(eq(E.id, e2));
    expect(await names({ ...A.ctx })).toEqual(["Salle", "Terrasse"]);
    nouvelAffichage();
    expect(await names(A.ctx)).toEqual(["Salle", "Véranda"]);
    await db.update(E).set({ name: "Terrasse" }).where(eq(E.id, e2));
  });

  it("un accès limité, un autre restaurant ou un autre compte garde sa propre liste", async () => {
    expect(await names(A.ctx)).toEqual(["Salle", "Terrasse"]);
    expect(await names({ ...A.ctx, establishmentIds: [e1] })).toEqual(["Salle"]);
    expect(await names({ ...A.ctx, establishmentIds: [e2] })).toEqual(["Terrasse"]);
    expect(await names({ ...A.ctx, establishmentIds: [] })).toEqual([]);
    expect(await names(B.ctx)).toEqual([]);
  });

  it("une page qui trie ou vide sa liste ne change pas celle des autres", async () => {
    (await listEstablishments(A.ctx)).length = 0;
    expect(await names(A.ctx)).toEqual(["Salle", "Terrasse"]);
    (await getModulePacks(A.ctx)).length = 0;
    expect((await getModulePacks(A.ctx)).length).toBeGreaterThan(0);
  });

  it("un module changé se voit dès la page suivante", async () => {
    await getModulePacks(A.ctx);
    await setModulePacks(A.ctx, ["haccp"]);
    nouvelAffichage();
    expect(await getModulePacks(A.ctx)).toEqual(["haccp"]);
  });
});
