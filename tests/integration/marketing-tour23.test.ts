import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer, customerView, exportCustomers, listCustomers } from "@/lib/services/reservations/customers";
import { socialInsights } from "@/lib/services/marketing/social-insights";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-30";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour 23");
  const co = await createCompany(A.ctx, { legalName: "Exemple SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("export des clients", () => {
  it("reprend la recherche, le filtre et l'étiquette de la liste, et l'inscrit au journal", async () => {
    await createCustomer(A.ctx, { lastName: "Essai Un", vip: true, tags: ["bar"] });
    await createCustomer(A.ctx, { lastName: "Essai Deux", vip: true });
    await createCustomer(A.ctx, { lastName: "Autre", tags: ["bar"] });
    const view = customerView((k) => ({ q: " Essai\0 ", f: "vip", tag: "bar" })[k]);
    expect(view).toEqual({ q: "Essai", filter: "vip", tag: "bar" });
    const rows = await exportCustomers(A.ctx, TODAY, undefined, view);
    expect(rows.map((r) => r.lastName)).toEqual(["Essai Un"]);
    expect((await listCustomers(A.ctx, { ...view, today: TODAY })).total).toBe(1);
    const [log] = await db
      .select({ after: schema.auditLog.after })
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "customer.export")),
      )
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(1);
    expect(log!.after).toEqual({ count: 1, filter: "vip", tag: "bar", search: true });
    expect(await exportCustomers(A.ctx, TODAY)).toHaveLength(3);
    expect(customerView(() => ["x"])).toEqual({ q: "", filter: "tous", tag: "" });
  });
});

describe("idées de publication", () => {
  it("une publication en échec ou jamais validée ne compte pas comme parue", async () => {
    const now = new Date("2026-11-30T12:00:00Z");
    const post = (status: string, day: string) =>
      db.insert(schema.socialPosts).values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        source: "manuel",
        kind: "post",
        mediaIds: [],
        networks: ["instagram"],
        caption: "Essai",
        scheduledAt: new Date(`${day}T10:00:00Z`),
        status,
        publicToken: `jeton-${status}-${day}`,
      });
    await post("echec", "2026-11-27");
    await post("a_valider", "2026-11-28");
    await post("a_valider", "2026-12-02");
    await post("publie", "2026-11-29");
    const rythme = (await socialInsights(A.ctx, est, now)).ideas.find((i) => i.key === "rythme");
    expect(rythme!.detail).toMatch(/^2 publications/);
  });
});
