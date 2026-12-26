import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, type SQL } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addCoolingPoint, finishCooling, startCooling } from "@/lib/services/haccp/haccp-cooling";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Appli HACCP, tour 37 : réseau lent, la même mesure repart alors que le premier envoi n'est pas fini. Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Réseau lent");
  const co = await createCompany(A.ctx, { legalName: "Lent SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cuisine" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("même mesure envoyée deux fois ensemble", () => {
  it("refroidissement : une seule mesure, aucun des deux envois ne finit en erreur", async () => {
    for (let i = 0; i < 5; i++) {
      const s = await startCooling(A.ctx, { establishmentId: est, productLabel: `Sauce ${i}`, temperature: "75" });
      const clientRef = randomUUID();
      const r = await Promise.allSettled(
        [1, 2, 3].map(() => addCoolingPoint(A.ctx, { id: s.id, temperature: "40", clientRef })),
      );
      expect(r.map((x) => x.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
      const PT = schema.productTemperaturePoints;
      expect(await db.select().from(PT).where(eq(PT.productTemperatureId, s.id))).toHaveLength(1);
    }
  });

  it("fin sans réseau : le même envoi en double réussit, une autre mesure est refusée avec la raison", async () => {
    for (let i = 0; i < 5; i++) {
      const s = await startCooling(A.ctx, { establishmentId: est, productLabel: `Crème ${i}`, temperature: "75" });
      const offline = { at: new Date(Date.now() + 1000).toISOString(), clientRef: randomUUID() };
      const now = new Date(Date.now() + 2000);
      const r = await Promise.allSettled(
        [1, 2, 3].map(() => finishCooling(A.ctx, { id: s.id, temperature: "3", offline }, now)),
      );
      expect(r.map((x) => x.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
      await expect(finishCooling(A.ctx, { id: s.id, temperature: "8", offline }, now)).rejects.toThrow(
        /terminé entre-temps avec une autre mesure/,
      );
    }
  });

  it("fin sans réseau : le premier envoi passe entre les deux lectures du second, le second réussit aussi", async () => {
    const s = await startCooling(A.ctx, { establishmentId: est, productLabel: "Velouté", temperature: "75" });
    const envoi = {
      id: s.id,
      temperature: "3",
      offline: { at: new Date(Date.now() + 1000).toISOString(), clientRef: randomUUID() },
    };
    const now = new Date(Date.now() + 2000);
    let lectures = 0;
    // Deuxième lecture du second envoi : le premier se termine juste avant.
    const base = new Proxy(db, {
      get(cible, nom) {
        const valeur = Reflect.get(cible, nom);
        if (nom !== "select" || lectures >= 2) return typeof valeur === "function" ? valeur.bind(cible) : valeur;
        return () => ({
          from: (table: typeof schema.productTemperatures) => ({
            where: async (filtre: SQL) => {
              if (++lectures === 2) await finishCooling(A.ctx, envoi, now);
              return db.select().from(table).where(filtre);
            },
          }),
        });
      },
    });
    const fin = await finishCooling(A.ctx, envoi, now, base);
    expect(lectures).toBeGreaterThanOrEqual(2);
    expect(fin.status).toBe("termine");
  });
});
