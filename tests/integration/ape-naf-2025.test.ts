import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { refreshApeCodes } from "@/lib/services/account/ape-refresh";
import type { DirectoryFetcher } from "@/lib/structure/company-directory";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { makeTenant, resetTestDatabase } from "./helpers";

// SIRET de démonstration à clé valide, réponses de l'annuaire simulées : aucun appel réel.
const SIRET = "55203253400646";
const E = schema.establishments;
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let estA = "",
  estB = "";
let calls = 0;
const answer =
  (naf25: string | null, status = 200): DirectoryFetcher =>
  async () => {
    calls++;
    return {
      ok: status === 200,
      status,
      json: async () => ({
        results: [
          {
            siren: SIRET.slice(0, 9),
            siege: { siret: SIRET, activite_principale: "56.10A", activite_principale_naf25: naf25 },
          },
        ],
      }),
    };
  };
const set = (id: string, v: Partial<typeof E.$inferInsert>) => db.update(E).set(v).where(eq(E.id, id));
const ape = async (id: string) => (await db.select({ a: E.apeCode }).from(E).where(eq(E.id, id)))[0]!.a;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Ape");
  B = await makeTenant("ApeDeja");
  const open = async (t: typeof A) =>
    (
      await createEstablishment(t.ctx, {
        companyId: (await createCompany(t.ctx, { legalName: "Exemple" })).id,
        name: "Salle",
      })
    ).id;
  estA = await open(A);
  estB = await open(B);
  await set(estA, { siret: SIRET, apeCode: "56.10A" });
  await set(estB, { siret: SIRET, apeCode: "56.11J" });
});
afterAll(async () => {
  await pool.end();
});

describe("nouveau code APE relu dans l'annuaire (NAF 2025)", () => {
  it("rien avant le 1er janvier 2027, pas même un appel", async () => {
    expect(await refreshApeCodes("2026-12-31", { fetcher: answer("56.11G") })).toEqual({ checked: 0, updated: 0 });
    expect(calls).toBe(0);
  });

  it("nouveau code pas encore publié ou annuaire en panne : l'ancien reste", async () => {
    expect((await refreshApeCodes("2027-01-01", { fetcher: answer(null) })).updated).toBe(0);
    expect((await refreshApeCodes("2027-01-01", { fetcher: answer("56.11G", 503) })).updated).toBe(0);
    expect(await ape(estA)).toBe("56.10A");
  });

  it("code publié : remplacé et tracé ; un code déjà à jour n'est ni relu ni touché", async () => {
    calls = 0;
    expect(await refreshApeCodes("2027-01-02", { fetcher: answer("56.11G") })).toEqual({ checked: 1, updated: 1 });
    expect(calls).toBe(1);
    expect(await ape(estA)).toBe("56.11G");
    expect(await ape(estB)).toBe("56.11J");
    const [log] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "establishment.ape_naf2025"),
        ),
      );
    expect(log?.before).toEqual({ apeCode: "56.10A" });
    expect(log?.after).toMatchObject({ apeCode: "56.11G" });
    expect((await refreshApeCodes("2027-01-03", { fetcher: answer("56.11G") })).checked).toBe(0);
  });
});
