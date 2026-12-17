import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { pool, schema, db } from "@/lib/db/pool";
import { bindTenant, currentTenant, withoutTenant } from "@/lib/db/tenant";
import { createCompany } from "@/lib/services/account/structure";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * SEC-001 : l'organisation liée par la session vaut pour TOUTE la requête Next.js (mémoire de requête de Next), même quand
 * la liaison a lieu dans une fonction appelée (enterWith ne remonte pas à l'appelant) ou dans un rendu parallèle.
 * Données fictives ; la requête Next est simulée avec la vraie mémoire de requête du serveur.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Requete A");
  B = await makeTenant("Requete B");
  await createCompany(A.ctx, { legalName: "Requete A SAS" });
  await createCompany(B.ctx, { legalName: "Requete B SAS" });
});
afterAll(async () => {
  await pool.end();
});

/** Exécute fn comme dans une requête Next.js (même mémoire de requête que cookies() et headers()). */
const inNextRequest = <T>(fn: () => Promise<T>) =>
  (workUnitAsyncStorage as unknown as { run: (s: object, f: () => Promise<T>) => Promise<T> }).run(
    { type: "request", phase: "render" },
    fn,
  );
const sqlRole = async () =>
  (await pool.query<{ u: string; org: string }>("SELECT current_user AS u, current_setting('app.org_id', true) AS org"))
    .rows[0]!;

describe("isolation liée à la requête (SEC-001)", () => {
  it("liaison faite dans une fonction appelée : visible par l'appelant et par les rendus parallèles", async () => {
    await inNextRequest(async () => {
      const session = async () => {
        await Promise.resolve();
        bindTenant(A.org.id);
      };
      await session();
      expect(currentTenant()).toBe(A.org.id);
      const [r1, r2] = await Promise.all([
        sqlRole(),
        (async () => {
          await new Promise((r) => setTimeout(r, 5));
          return sqlRole();
        })(),
      ]);
      expect(r1).toEqual({ u: "altair_tenant", org: A.org.id });
      expect(r2).toEqual({ u: "altair_tenant", org: A.org.id });
      // Une requête qui oublie son filtre ne voit que son organisation.
      const cos = await db.select({ org: schema.companies.organizationId }).from(schema.companies);
      expect(cos.map((o) => o.org)).toEqual([A.org.id]);
    });
  });

  it("deux requêtes simultanées de deux restaurants ne se mélangent pas", async () => {
    const run = (org: string) =>
      inNextRequest(async () => {
        await (async () => bindTenant(org))();
        await new Promise((r) => setTimeout(r, 10));
        return (await sqlRole()).org;
      });
    expect(await Promise.all([run(A.org.id), run(B.org.id), run(A.org.id)])).toEqual([A.org.id, B.org.id, A.org.id]);
  });

  it("withoutTenant reste prioritaire ; une requête sans session n'hérite de rien", async () => {
    await inNextRequest(async () => {
      bindTenant(A.org.id);
      expect((await withoutTenant(() => sqlRole())).org).toBe("");
    });
    // Requête suivante sans session (page publique, connexion) : rôle propriétaire, aucune organisation d'une autre requête.
    expect(await inNextRequest(async () => currentTenant())).toBeNull();
    expect(await inNextRequest(sqlRole)).toEqual({ u: expect.not.stringMatching(/^altair_tenant$/), org: "" });
  });
});
