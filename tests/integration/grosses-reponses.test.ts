import { sql } from "drizzle-orm";
import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/lib/db/pool";

/** Audit 360°, C10-175 : une très grosse réponse de la base laisse passer les autres pages, sans perdre ni déplacer une ligne. */
const essai = pgTable("essai_grosses_reponses", {
  n: integer("n").notNull(),
  mot: text("mot"),
  le: timestamp("le", { withTimezone: true }).notNull(),
});
const N = 60_000;

beforeAll(async () => {
  await pool.query(
    "CREATE TABLE IF NOT EXISTS essai_grosses_reponses (n int NOT NULL, mot text, le timestamptz NOT NULL)",
  );
  await pool.query("TRUNCATE essai_grosses_reponses");
  await pool.query(
    `INSERT INTO essai_grosses_reponses SELECT i, CASE WHEN i % 7 = 0 THEN NULL ELSE repeat('é', i % 90) END, timestamptz '2026-01-01' + i * interval '1 minute' FROM generate_series(1, ${N}) i`,
  );
});
afterAll(async () => {
  await pool.query("DROP TABLE IF EXISTS essai_grosses_reponses");
  await pool.end();
});

/** Nombre de fois où une autre page aurait pu répondre pendant le travail. */
async function pendant<T>(travail: Promise<T>): Promise<{ fait: T; tours: number }> {
  let tours = 0;
  const compte = setInterval(() => tours++, 1);
  try {
    return { fait: await travail, tours };
  } finally {
    clearInterval(compte);
  }
}

describe("grosses réponses de la base", () => {
  it("toutes les lignes, dans l'ordre, et la main rendue pendant la lecture", async () => {
    const { fait, tours } = await pendant(db.select().from(essai).orderBy(essai.n));
    expect(fait).toHaveLength(N);
    const debut = Date.parse("2026-01-01T00:00:00Z");
    const ecart = (await pool.query("SELECT extract(epoch FROM min(le)) * 1000 AS d FROM essai_grosses_reponses"))
      .rows[0];
    const t1 = Number(ecart.d);
    expect(Math.abs(t1 - debut)).toBeLessThan(86_400_000);
    const faux = fait.filter(
      (l, i) =>
        l.n !== i + 1 || l.mot !== (l.n % 7 === 0 ? null : "é".repeat(l.n % 90)) || l.le.getTime() !== t1 + i * 60_000,
    );
    expect(faux).toEqual([]);
    // D'une traite, le compteur ne passait que deux ou trois fois.
    expect(tours).toBeGreaterThan(8);
  });

  it("plusieurs grosses lectures à la fois et une transaction : rien ne se mélange", async () => {
    const lire = (reste: number) =>
      db
        .select({ n: essai.n })
        .from(essai)
        .where(sql`${essai.n} % 4 = ${reste}`)
        .orderBy(essai.n);
    const [a, b, c] = await Promise.all([
      lire(1),
      lire(2),
      db.transaction(async (tx) => {
        const tout = await tx.select().from(essai).orderBy(essai.n);
        await tx.insert(essai).values({ n: N + 1, mot: null, le: new Date() });
        return { avant: tout.length, apres: await tx.$count(essai) };
      }),
    ]);
    expect(a.length).toBe(N / 4);
    expect(a.every((l, i) => l.n === i * 4 + 1)).toBe(true);
    expect(b.every((l, i) => l.n === i * 4 + 2)).toBe(true);
    expect(c).toEqual({ avant: N, apres: N + 1 });
  });

  it("une erreur au milieu d'une grosse réponse arrive à la page, et la connexion resservira", async () => {
    await expect(
      pool.query("SELECT repeat('x', 500), 1 / (50000 - i) FROM generate_series(1, 60000) i"),
    ).rejects.toThrow(/zero/);
    expect((await pool.query("SELECT 1 AS un")).rows).toEqual([{ un: 1 }]);
  });
});
