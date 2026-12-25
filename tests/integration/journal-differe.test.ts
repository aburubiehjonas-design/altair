import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, asc, eq, like, sql } from "drizzle-orm";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { writeAudit } from "@/lib/services/core/audit";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360°, chantier 12, tour 29 (C12-105) : le journal n'est réservé qu'au moment de valider. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const J = schema.auditLog,
  F = schema.suppliers;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const noter = (dbx: DB, action: string, t = A) =>
  writeAudit(dbx, { organizationId: t.org.id, userId: t.ctx.userId, action: `essai.${action}`, entityType: "essai" });
const lus = async (prefixe: string, dbx: DB = db) =>
  (
    await dbx
      .select({ action: J.action })
      .from(J)
      .where(and(eq(J.organizationId, A.org.id), like(J.action, `essai.${prefixe}%`)))
      .orderBy(asc(J.chainSeq))
  ).map((l) => l.action.slice(6));
const anomalies = async (t = A) => (await db.execute(sql`SELECT * FROM altair_audit_verify(${t.org.id})`)).rows;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Journal");
  B = await makeTenant("Voisin");
  await Promise.all([1, 2, 3, 4].map(() => db.execute(sql`SELECT pg_sleep(0.05)`)));
});
afterAll(async () => {
  await pool.end();
});

describe("le journal ne bloque plus les autres gestes", () => {
  it("fiche touchée après le journal d'un côté, avant de l'autre : aucun des deux n'est annulé", async () => {
    const [f] = await db
      .insert(F)
      .values({ organizationId: A.org.id, name: "Fictif", createdBy: A.ctx.userId })
      .returning({ id: F.id });
    const changer = (tx: DB, notes: string) => tx.update(F).set({ notes }).where(eq(F.id, f!.id));
    const r = await Promise.allSettled([
      db.transaction(async (tx) => {
        await noter(tx, "croise-1");
        await pause(200);
        await changer(tx, "un");
      }),
      db.transaction(async (tx) => {
        await changer(tx, "deux");
        await pause(400);
        await noter(tx, "croise-2");
      }),
    ]);
    expect(r.map((x) => x.status)).toEqual(["fulfilled", "fulfilled"]);
    expect((await lus("croise")).sort()).toEqual(["croise-1", "croise-2"]);
  });

  it("une opération longue ne fait pas attendre les autres enregistrements de l'entreprise", async () => {
    let finie = false;
    const longue = db.transaction(async (tx) => {
      await noter(tx, "longue");
      await pause(1_000);
      finie = true;
    });
    await pause(100);
    await noter(db, "courte");
    expect(finie).toBe(false);
    await longue;
  });

  it("deux entreprises notées dans l'ordre inverse : aucun des deux gestes n'est annulé", async () => {
    const deux = (un: typeof A, autre: typeof A) =>
      db.transaction(async (tx) => {
        await noter(tx, "inverse", un);
        await pause(150);
        await noter(tx, "inverse", autre);
      });
    const r = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => (i % 2 ? deux(A, B) : deux(B, A))));
    expect(r.every((x) => x.status === "fulfilled")).toBe(true);
    expect([await anomalies(A), await anomalies(B)]).toEqual([[], []]);
  });

  it("une autre copie du module (Next.js en compile une par page) garde aussi ses lignes pour la fin", async () => {
    vi.resetModules();
    const copie = await import("@/lib/db/journal-differe");
    await db.transaction(async (tx) => {
      const ligne = { organizationId: A.org.id, action: "essai.autre-copie", entityType: "essai" };
      await copie.ecrireJournal(tx, ligne);
      expect(await lus("autre-copie", tx)).toEqual([]);
    });
    expect(await lus("autre-copie")).toEqual(["autre-copie"]);
  });
});

describe("rien ne se perd", () => {
  it("opération annulée : aucune ligne ; étape annulée : seulement les siennes ; l'ordre est gardé", async () => {
    await expect(
      db.transaction(async (tx) => {
        await noter(tx, "annulee");
        throw new Error("annulé");
      }),
    ).rejects.toThrow("annulé");
    expect(await lus("annulee")).toEqual([]);

    await db.transaction(async (tx) => {
      await noter(tx, "ordre-1");
      await tx.transaction(async (t) => {
        await noter(t, "ordre-2");
        await t.transaction((u) => noter(u, "ordre-3"));
      });
      await tx
        .transaction(async (t) => {
          await noter(t, "ordre-perdue");
          throw new Error("étape annulée");
        })
        .catch(() => {});
      await noter(tx, "ordre-4");
    });
    expect(await lus("ordre")).toEqual(["ordre-1", "ordre-2", "ordre-3", "ordre-4"]);
  });

  it("journal refusé par la base : l'opération entière est annulée", async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.insert(F).values({ organizationId: A.org.id, name: "Jamais créé", createdBy: A.ctx.userId });
        await writeAudit(tx, {
          organizationId: "00000000-0000-4000-8000-000000000000",
          userId: null,
          action: "essai.refuse",
          entityType: "essai",
        });
      }),
    ).rejects.toThrow(/audit_log/);
    expect(await db.$count(F, eq(F.name, "Jamais créé"))).toBe(0);
  });

  it("1 200 lignes en une opération : toutes là, dans l'ordre, chaîne intacte", async () => {
    await db.transaction(async (tx) => {
      for (let i = 0; i < 1_200; i++) await noter(tx, `lot-${i}`);
    });
    expect(await lus("lot")).toEqual(Array.from({ length: 1_200 }, (_, i) => `lot-${i}`));
    expect(await anomalies()).toEqual([]);
  });

  it("la fiche décrite change après coup : le journal garde ce qu'elle était", async () => {
    const fiche = { nom: "avant" };
    await db.transaction(async (tx) => {
      await writeAudit(tx, {
        organizationId: A.org.id,
        userId: null,
        action: "essai.copie",
        entityType: "essai",
        after: fiche,
      });
      fiche.nom = "changé";
    });
    const [l] = await db.select({ after: J.after }).from(J).where(eq(J.action, "essai.copie"));
    expect(l!.after).toMatchObject({ nom: "avant" });
  });
});
