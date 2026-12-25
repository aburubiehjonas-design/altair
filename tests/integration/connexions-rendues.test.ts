import { sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, pool } from "@/lib/db/pool";

/**
 * CA12-01 (contre-audit du 25/12/2026) : une connexion coupée à l'ouverture d'une transaction n'était jamais rendue. Après
 * quelques coupures de la base, les dix connexions étaient perdues et tout échouait jusqu'au redémarrage.
 */
const admin = new Client({ connectionString: process.env.DATABASE_URL });
const occupees = () => pool.totalCount - pool.idleCount;
beforeAll(async () => {
  await admin.connect();
});
afterAll(async () => {
  await admin.end();
  await pool.end();
});

describe("base coupée pendant que des personnes travaillent", () => {
  it("la connexion coupée juste à l'ouverture est rendue, et l'erreur remonte", async () => {
    const client = await pool.connect();
    const proto = Object.getPrototypeOf(client) as { query: (...a: unknown[]) => unknown };
    client.release();
    const vraie = proto.query;
    const coupe = vi.spyOn(proto, "query").mockImplementation(function (this: unknown, ...args: unknown[]) {
      const texte = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string })?.text;
      if (/^\s*begin/i.test(texte ?? "")) return Promise.reject(new Error("Connection terminated unexpectedly"));
      return Reflect.apply(vraie, this, args);
    });
    for (let i = 0; i < 12; i++)
      await expect(db.transaction(async () => undefined)).rejects.toThrow(/begin|terminated/);
    coupe.mockRestore();
    expect(occupees()).toBe(0);
    expect((await db.execute(sql`select 1 as un`)).rows).toEqual([{ un: 1 }]);
  });

  it("vingt coupures sous charge : toutes les connexions reviennent, et le travail reprend", async () => {
    const geste = async () => {
      for (let i = 0; i < 12; i++)
        await db
          .transaction(async (tx) => {
            await tx.execute(sql`select 1`);
            await tx.execute(sql`select 2`);
          })
          .catch(() => undefined);
    };
    for (let t = 1; t <= 20; t++) {
      const travail = Promise.all(Array.from({ length: 6 }, geste));
      await new Promise((r) => setTimeout(r, 3 + ((t * 7) % 23)));
      await admin.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()",
      );
      await travail;
    }
    expect(occupees()).toBe(0);
    expect((await db.execute(sql`select 1 as un`)).rows).toEqual([{ un: 1 }]);
  }, 60_000);
});
