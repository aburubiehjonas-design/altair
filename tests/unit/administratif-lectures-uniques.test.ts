/** Audit 360°, chantier 05, tour 79 : une page d'Administratif ne relit pas deux fois la même chose (C05-144). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({ lectures: 0, pages: new Map<unknown, unknown>() }));
// Dans un affichage, `cache` de React rend le même objet à toute la page ; `etat.pages` vidé = page suivante.
vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  cache: (f: () => unknown) => () => {
    if (!etat.pages.has(f)) etat.pages.set(f, f());
    return etat.pages.get(f);
  },
}));
vi.mock("@/lib/db/pool", async (orig) => {
  const suite: Record<string, unknown> = {};
  for (const k of ["from", "where", "orderBy", "innerJoin", "leftJoin", "limit"]) suite[k] = () => suite;
  suite.then = (ok: (v: unknown[]) => void) => ok([]);
  const db = { select: () => (etat.lectures++, suite) };
  return { ...(await orig<typeof import("@/lib/db/pool")>()), db };
});
import { db, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { employeeTransfers } from "@/lib/services/team/employee-homes";
import { openPacks } from "@/lib/services/administratif/administratif-annuaire";
import { listPayslips } from "@/lib/services/administratif/administratif-paie";

const qui = (organizationId: string, permissions: string[]) =>
  ({ organizationId, permissions: new Set(permissions) }) as unknown as AccessContext;

beforeEach(() => {
  etat.lectures = 0;
  etat.pages.clear();
});

describe("Administratif : une seule lecture par page", () => {
  it("mutations et modules ouverts : lus une fois, puis relus à la page suivante", async () => {
    for (let i = 0; i < 4; i++) await employeeTransfers("a", db);
    for (let i = 0; i < 3; i++) await openPacks(qui("a", []), db);
    expect(etat.lectures).toBe(2);
    etat.pages.clear();
    await employeeTransfers("a", db);
    expect(etat.lectures).toBe(3);
  });
  it("deux clients, deux salariés : jamais la même lecture", async () => {
    await employeeTransfers("a", db);
    await employeeTransfers("b", db);
    await employeeTransfers("a", db, "s1");
    await employeeTransfers("a", db, "s2");
    expect(etat.lectures).toBe(4);
  });
  it("dans une transaction, chaque appel lit la base", async () => {
    const tx = { ...db } as unknown as DB;
    await employeeTransfers("a", tx);
    await employeeTransfers("a", tx);
    expect(etat.lectures).toBe(2);
  });
  it("bulletins : le droit est vérifié avant la lecture partagée", async () => {
    const mois = { from: "2026-10", to: "2026-12" };
    const avec = qui("a", ["team.manage", "team.sensitive"]);
    await listPayslips(avec, "e1", mois, db);
    const lues = etat.lectures;
    await listPayslips(avec, "e1", mois, db);
    expect(etat.lectures).toBe(lues);
    expect(await listPayslips(qui("a", ["team.view"]), "e1", mois, db)).toEqual([]);
    await listPayslips(avec, "e2", mois, db);
    expect(etat.lectures).toBeGreaterThan(lues);
  });
});
