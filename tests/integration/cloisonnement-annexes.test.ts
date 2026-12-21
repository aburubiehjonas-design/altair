import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit sécurité, tour 2 (migration 0292) : tables sans organization_id cloisonnées sous altair_tenant (mercuriales reçues
 * par e-mail, restaurants, appareils connus). Les requêtes oublient VOLONTAIREMENT leur filtre. Données fictives.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let inboxA: string, inboxB: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Alpha");
  B = await makeTenant("Beta");
  const est = async (t: typeof A, name: string) =>
    (
      await createEstablishment(t.ctx, {
        companyId: (await createCompany(t.ctx, { legalName: `${name} SAS` })).id,
        name,
      })
    ).id;
  const [ea, eb] = [await est(A, "Alpha"), await est(B, "Beta")];
  const inbox = async (establishmentId: string, token: string) =>
    (await db.insert(schema.priceListInboxes).values({ establishmentId, token }).returning())[0]!.id;
  inboxA = await inbox(ea, "alpha123");
  inboxB = await inbox(eb, "beta4567");
  for (const inboxId of [inboxA, inboxB])
    await db.insert(schema.priceListMails).values({
      inboxId,
      messageId: `<m-${inboxId}@test>`,
      receivedAt: new Date(),
      status: "traite",
      subject: inboxId === inboxB ? "Mercuriale Beta" : "Mercuriale Alpha",
    });
  for (const t of [A, B])
    await db
      .insert(schema.knownDevices)
      .values({ userId: t.ctx.userId, tokenHash: `h-${t.ctx.userId}`, label: "Téléphone", lastIp: "198.51.100.7" });
});
afterAll(async () => {
  await pool.end();
});

describe("tables annexes cloisonnées (tour 2)", () => {
  it("mercuriales reçues : adresse secrète et e-mails d'un autre restaurant invisibles", async () => {
    await withTenant(A.ctx.organizationId, async () => {
      const inboxes = await db.select({ id: schema.priceListInboxes.id }).from(schema.priceListInboxes);
      expect(inboxes.map((r) => r.id)).toEqual([inboxA]);
      const mails = await db.select({ s: schema.priceListMails.subject }).from(schema.priceListMails);
      expect(mails.map((r) => r.s)).toEqual(["Mercuriale Alpha"]);
      const n = await db
        .update(schema.priceListInboxes)
        .set({ disabledAt: new Date() })
        .where(eq(schema.priceListInboxes.id, inboxB))
        .returning();
      expect(n).toEqual([]);
    });
  });

  it("restaurants : le sien seulement ; un autre ne se modifie pas", async () => {
    await withTenant(A.ctx.organizationId, async () => {
      const orgs = await db.select({ id: schema.organizations.id }).from(schema.organizations);
      expect(orgs.map((r) => r.id)).toEqual([A.ctx.organizationId]);
      const n = await db
        .update(schema.organizations)
        .set({ name: "Piraté" })
        .where(eq(schema.organizations.id, B.ctx.organizationId))
        .returning();
      expect(n).toEqual([]);
    });
    const [b] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, B.ctx.organizationId));
    expect(b!.name).not.toBe("Piraté");
  });

  it("appareils connus : seulement ceux des membres du restaurant", async () => {
    await withTenant(A.ctx.organizationId, async () => {
      const d = await db.select({ u: schema.knownDevices.userId }).from(schema.knownDevices);
      expect(d.map((r) => r.u)).toEqual([A.ctx.userId]);
    });
  });
});
