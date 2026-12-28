import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { pool } from "@/lib/db/pool";
import { siLibre } from "@/lib/db/verrou";

// Audit 360° C12-002 : l'application tourne en deux processus ; une garde en mémoire n'en protège qu'un. L'autre copie
// est jouée ici par une seconde connexion à la base.
const autre = new Client({ connectionString: process.env.DATABASE_URL });
const prendre = async (nom: string) =>
  (await autre.query<{ ok: boolean }>("SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok", [nom])).rows[0]!.ok;
const rendre = (nom: string) => autre.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [nom]);

beforeAll(async () => {
  await autre.connect();
});
afterAll(async () => {
  await autre.end();
  await pool.end();
});

describe("un travail à la fois, toutes copies du serveur confondues", () => {
  it("refusé tant qu'une autre copie le tient, accepté ensuite", async () => {
    expect(await prendre("essai:a")).toBe(true);
    let fait = 0;
    expect(await siLibre("essai:a", async () => ++fait)).toEqual({ pris: false });
    expect(fait).toBe(0);
    await rendre("essai:a");
    expect(await siLibre("essai:a", async () => ++fait)).toEqual({ pris: true, valeur: 1 });
  });

  it("refusé aussi dans la même copie, sans bloquer un autre nom, et visible de l'autre copie", async () => {
    const r = await siLibre("essai:b", async () => {
      expect(await prendre("essai:b")).toBe(false);
      return [await siLibre("essai:b", async () => 1), await siLibre("essai:c", async () => 2)];
    });
    expect(r).toEqual({ pris: true, valeur: [{ pris: false }, { pris: true, valeur: 2 }] });
  });

  it("vingt demandes au même instant : une seule par nom, les autres noms passent (C12-326)", async () => {
    const lent = () => new Promise<number>((ok) => setTimeout(() => ok(1), 30));
    const r = await Promise.all(Array.from({ length: 20 }, (_, i) => siLibre(`essai:nombreux:${i % 10}`, lent)));
    expect(r.map((x) => x.pris)).toEqual([...Array(10).fill(true), ...Array(10).fill(false)]);
  });

  it("une erreur remonte et rend le verrou ; aucune connexion ne reste ouverte ensuite", async () => {
    await expect(
      siLibre("essai:d", async () => {
        throw new Error("panne");
      }),
    ).rejects.toThrow("panne");
    expect(await prendre("essai:d")).toBe(true);
    await rendre("essai:d");
    await expect
      .poll(
        async () =>
          (
            await autre.query<{ n: number }>(
              "SELECT count(*)::int n FROM pg_locks WHERE locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database())",
            )
          ).rows[0]!.n,
      )
      .toBe(0);
  });
});
