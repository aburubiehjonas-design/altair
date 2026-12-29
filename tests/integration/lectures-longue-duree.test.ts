import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { derniersPassages } from "@/lib/db/dernier-passage";
import { serviceDayOf } from "@/lib/db/service-day";
import { serviceDay } from "@/lib/haccp/service-time";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { auditFilterOptions } from "@/lib/services/compliance/audit-journal";
import { pennylaneOverview } from "@/lib/services/finance/pennylane-apercu";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Tour 175 (C12-341 à 344) : les lectures qui relisaient tout l'historique d'un restaurant n'en lisent plus que l'utile. Chaque
 * nouvelle lecture est comparée à l'ancienne, écrite ici en clair, sur les mêmes lignes.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;
const J = schema.auditLog,
  R = schema.cleaningRecords;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Longue durée");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Longue SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Un" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Deux" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("C12-341 : auteurs et types du journal", () => {
  const reference = async (org: string, only?: string) => {
    const rows = await db
      .select({ u: J.userId, t: J.entityType })
      .from(J)
      .where(and(eq(J.organizationId, org), only ? eq(J.establishmentId, only) : undefined));
    return {
      authors: [...new Set(rows.flatMap((r) => (r.u ? [r.u] : [])))].sort(),
      types: [...new Set(rows.map((r) => r.t))].sort(),
    };
  };
  const read = async (ctx: typeof A.ctx) => {
    const o = await auditFilterOptions(ctx);
    return { authors: o.authors.map((a) => a.id).sort(), types: [...o.entityTypes].sort() };
  };

  it("mêmes listes qu'en relisant tout le journal, sans rien du voisin", async () => {
    const C = await makeTenant("Ancien");
    await db.insert(J).values(
      [
        [A.userId, "alpha", est],
        [A.userId, "alpha", est2],
        [C.userId, "beta", est2],
        [null, "gamma", null],
        [null, "Zeta", est],
      ].map(([userId, entityType, establishmentId]) => ({
        organizationId: A.org.id,
        userId,
        entityType: entityType!,
        establishmentId,
        action: "test.x",
      })),
    );
    await db.insert(J).values({
      organizationId: B.org.id,
      userId: B.userId,
      entityType: "secret_du_voisin",
      action: "test.x",
    });
    const all = await read(A.ctx);
    expect(all).toEqual(await reference(A.org.id));
    expect(all.authors).toEqual([A.userId, C.userId].sort());
    expect(all.types).toEqual(expect.arrayContaining(["alpha", "beta", "gamma", "Zeta"]));
    expect(all.types).not.toContain("secret_du_voisin");
  });

  it("un membre limité à un établissement ne voit que ce qui s'y est passé", async () => {
    const limited = { ...A.ctx, establishmentIds: [est] };
    const seen = await read(limited);
    expect(seen).toEqual(await reference(A.org.id, est));
    expect(seen.types).not.toContain("beta");
  });

  it("un journal vide donne des listes vides", async () => {
    const V = await makeTenant("Vide");
    expect(await reference(V.org.id)).toEqual({ authors: [], types: [] });
    expect(await read(V.ctx)).toEqual({ authors: [], types: [] });
  });
});

describe("C12-342 : dernier passage de nettoyage", () => {
  it("même passage qu'en relisant tout l'historique, changements d'heure et passages annulés compris", async () => {
    const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
    const ids: string[] = [];
    for (const name of ["Sols", "Hotte", "Annulé", "Jamais"])
      ids.push((await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name, frequency: "jour" })).id);
    // Autour de 4 h (fin de journée de service) les jours de changement d'heure, et un jour ordinaire.
    const hours = ["2026-03-28T23:30", "2026-03-29T01:59", "2026-03-29T02:00", "2026-10-25T01:30", "2026-10-25T03:00"];
    const more = ["2026-12-14T02:59:59", "2026-12-14T03:00:00", "2026-12-14T22:10:00", "2026-12-15T10:00:00"];
    const at = [...hours, ...more].map((h) => new Date(`${h}Z`));
    await db.insert(R).values(
      [
        ...at.map((doneAt, i) => ({ taskId: ids[i % 2]!, doneAt })),
        ...at.map((doneAt) => ({ taskId: ids[1]!, doneAt: new Date(doneAt.getTime() - 60_000) })),
        ...at.map((doneAt) => ({ taskId: ids[2]!, doneAt, cancelled: true })),
      ].map(({ taskId, doneAt, ...x }) => ({
        organizationId: A.org.id,
        establishmentId: est,
        taskId,
        doneAt,
        recordedBy: A.userId,
        ...("cancelled" in x && { cancelledAt: new Date(), cancelledBy: A.userId, cancelReason: "Erreur" }),
      })),
    );

    const whole = await db
      .selectDistinctOn([R.taskId], { id: R.taskId, doneAt: R.doneAt, by: schema.users.displayName })
      .from(R)
      .innerJoin(schema.users, eq(schema.users.id, R.recordedBy))
      .where(and(inArray(R.taskId, ids), isNull(R.cancelledAt)))
      .orderBy(R.taskId, desc(R.doneAt));
    const sort = <T extends { id: string }>(l: T[]) => [...l].sort((x, y) => x.id.localeCompare(y.id));
    const now = await derniersPassages(db, ids);
    expect(now).toHaveLength(2);
    expect(sort(now)).toEqual(sort(whole));

    for (const day of [
      "2026-03-28",
      "2026-03-29",
      "2026-03-30",
      "2026-10-25",
      "2026-12-13",
      "2026-12-14",
      "2026-12-15",
    ]) {
      const old = await db
        .select({ id: R.taskId, last: sql<string>`max(${serviceDayOf(R.doneAt)})::text` })
        .from(R)
        .where(and(inArray(R.taskId, ids), isNull(R.cancelledAt), sql`${serviceDayOf(R.doneAt)} < ${day}::date`))
        .groupBy(R.taskId);
      const fresh = (await derniersPassages(db, ids, day)).map((x) => ({ id: x.id, last: serviceDay(x.doneAt) }));
      expect(sort(fresh), day).toEqual(sort(old));
    }
    expect(await derniersPassages(db, [])).toEqual([]);
  });
});

describe("C12-344 : page Pennylane", () => {
  it("montre les 50 dernières opérations et dit leur vrai nombre", async () => {
    const P = schema.pennylaneRecords;
    const line = (org: string, establishmentId: string, i: number) => ({
      organizationId: org,
      establishmentId,
      kind: "transaction" as const,
      externalId: `t${String(i).padStart(3, "0")}`,
      date: `2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`,
      amount: "-10.00",
    });
    await db
      .insert(P)
      .values([
        ...Array.from({ length: 60 }, (_, i) => line(A.org.id, est, i)),
        ...Array.from({ length: 3 }, (_, i) => line(A.org.id, est2, i)),
      ]);
    const o = await pennylaneOverview(A.ctx, est, "2026-12-29");
    expect(o.counts).toEqual({ suppliers: 0, customers: 0, transactions: 60 });
    expect(o.transactions.map((t) => t.externalId)).toEqual(
      Array.from({ length: 50 }, (_, i) => `t${String(59 - i).padStart(3, "0")}`),
    );
  });
});

describe("C12-343 : index des lectures par période", () => {
  it("les quatre index existent et l'index des lignes de commande par société seule a disparu", async () => {
    const r = await db.execute(sql`select indexname as n, indexdef as d from pg_indexes where schemaname = 'public'
      and tablename in ('audit_log', 'purchase_orders', 'purchase_order_lines', 'trace_labels')`);
    const defs = new Map((r.rows as { n: string; d: string }[]).map((x) => [x.n, x.d.replace(/^.*\(/, "(")]));
    expect(defs.get("audit_log_author_idx")).toBe("(organization_id, user_id, created_at)");
    expect(defs.get("purchase_orders_received_idx")).toBe("(organization_id, establishment_id, received_date)");
    expect(defs.get("purchase_order_lines_org_order_idx")).toBe("(organization_id, order_id)");
    expect(defs.get("trace_labels_dlc_idx")).toBe("(organization_id, establishment_id, dlc)");
    expect(defs.has("purchase_order_lines_organization_id_fk_idx")).toBe(false);
  });
});
