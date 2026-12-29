/** Relève, après chaque fichier d'essais, ce qu'ALTAIR a changé dans le restaurant fantôme (scripts/restaurant-fantome.mjs). */
import { appendFileSync } from "node:fs";
import pg from "pg";
import { afterAll, expect } from "vitest";

afterAll(async () => {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    const { rows } = await c.query("SELECT t, op, left(q, 1500) q, count(*)::int n FROM zz.viol GROUP BY 1, 2, 3");
    const [o] = (await c.query("SELECT count(*)::int n FROM zz.ombres")).rows;
    const fichier = expect.getState().testPath?.split("/tests/")[1];
    appendFileSync(process.env.ALTAIR_FANTOME!, `${JSON.stringify({ fichier, jumelles: o.n, modifiees: rows })}\n`);
    await c.query("TRUNCATE zz.viol, zz.rate, zz.ombres");
  } finally {
    await c.end();
  }
}, 60_000);
