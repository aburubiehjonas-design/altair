import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { runWeeklyHaccpDigest } from "@/lib/services/haccp/haccp-weekly";
import * as daily from "@/lib/services/haccp/haccp-daily";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { seal } from "@/lib/auth/secret-box";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
// Lundi 14/12/2026 9 h à Paris : semaine écoulée du 7 au 13.
const NOW = new Date("2026-12-14T08:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Resume");
  B = await makeTenant("Vide");
  const co = await createCompany(A.ctx, { legalName: "Résumé SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Comptoir" })).id;
  const fr = await saveEquipment(A.ctx, null, {
    establishmentId: est,
    name: "Frigo",
    kind: "refrigerateur",
    tempMin: "0",
    tempMax: "4",
    readingsPerDay: 1,
  });
  await db.execute(sql`update equipment set created_at = '2026-12-01T10:00:00Z' where id = ${fr.id}`);
  // Trois relevés sur sept jours.
  for (const d of ["2026-12-07", "2026-12-08", "2026-12-09"]) {
    await db.insert(schema.temperatureReadings).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      equipmentId: fr.id,
      temperature: "3",
      conform: true,
      readAt: new Date(`${d}T09:00:00Z`),
      recordedBy: A.ctx.userId,
    });
  }
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "Test", appUrl: "https://altair.example" },
  });
  const coB = await createCompany(B.ctx, { legalName: "Vide SAS" });
  await createEstablishment(B.ctx, { companyId: coB.id, name: "Sans réglage" });
});
afterAll(async () => {
  await pool.end();
});

describe("Résumé HACCP du lundi (H-14)", () => {
  it("pas avant lundi 8 h, puis une seule fois, seulement aux organisations qui ont réglé l'HACCP", async () => {
    expect(await runWeeklyHaccpDigest(new Date("2026-12-14T06:00:00Z"))).toEqual({ organizations: 0, recipients: 0 });
    await accesArrete(A.org.id, true);
    expect(await runWeeklyHaccpDigest(NOW)).toEqual({ organizations: 0, recipients: 0 });
    await accesArrete(A.org.id, false);
    expect(await runWeeklyHaccpDigest(NOW, "https://altair.example")).toEqual({ organizations: 1, recipients: 1 });
    expect(await runWeeklyHaccpDigest(new Date("2026-12-15T08:00:00Z"), "https://altair.example")).toEqual({
      organizations: 0,
      recipients: 0,
    });
    const mails = await db
      .select()
      .from(schema.emailOutbox)
      .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, "resume_haccp")));
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe("HACCP : 42 % fait la semaine dernière");
    expect(mails[0]!.text).toContain("Relevés de température : 3/7");
    expect(mails[0]!.text).toContain("https://altair.example/haccp/suivi");
    expect(mails[0]!.text).not.toContain("{{prenom}}");
    const other = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.organizationId, B.org.id), eq(schema.notifications.kind, "resume_haccp")));
    expect(other).toHaveLength(0);
  });

  const mails = async () =>
    (
      await db
        .select({ id: schema.emailOutbox.id })
        .from(schema.emailOutbox)
        .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, "resume_haccp")))
    ).length;
  const later = new Date("2026-12-14T09:15:00Z");

  it("notification supprimée : le résumé ne repart pas (il repartait toutes les 15 minutes)", async () => {
    const n = await mails();
    await db.delete(schema.notifications).where(eq(schema.notifications.organizationId, A.org.id));
    expect(await runWeeklyHaccpDigest(later)).toEqual({ organizations: 0, recipients: 0 });
    expect(await mails()).toBe(n);
  });

  it("cloche coupée, e-mail gardé : un seul e-mail", async () => {
    await db.delete(schema.notificationDeliveries);
    await db.delete(schema.emailOutbox);
    await setPreference(A.ctx, { category: "resume_haccp", channel: "in_app", enabled: false });
    expect(await runWeeklyHaccpDigest(NOW)).toEqual({ organizations: 1, recipients: 1 });
    expect(await runWeeklyHaccpDigest(later)).toEqual({ organizations: 0, recipients: 0 });
    expect(await mails()).toBe(1);
  });

  it("C16-226 : un restaurant illisible, le résumé attend midi puis part en le nommant", async () => {
    await db.delete(schema.notificationDeliveries);
    await db.delete(schema.emailOutbox);
    const [co] = await db.select().from(schema.companies).where(eq(schema.companies.organizationId, A.org.id));
    const broken = (await createEstablishment(A.ctx, { companyId: co!.id, name: "Le Fournil" })).id;
    const real = daily.haccpDailyGrid;
    const spy = vi.spyOn(daily, "haccpDailyGrid").mockImplementation(async (ctx, id, ...rest) => {
      if (id === broken) throw new Error("illisible");
      return real(ctx, id, ...rest);
    });
    try {
      await expect(runWeeklyHaccpDigest(NOW)).rejects.toThrow(/illisible/);
      expect(await mails()).toBe(0);
      await expect(runWeeklyHaccpDigest(new Date("2026-12-14T12:00:00Z"))).rejects.toThrow(/illisible/);
      const [m] = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "resume_haccp"));
      expect(m!.text).toContain("Relevés de température : 3/7");
      expect(m!.text).toContain("Le Fournil : chiffres non lus cette fois-ci");
      expect(await runWeeklyHaccpDigest(new Date("2026-12-14T12:15:00Z"))).toMatchObject({ recipients: 0 });
    } finally {
      spy.mockRestore();
      await db.delete(schema.establishments).where(eq(schema.establishments.id, broken));
    }
  });

  it("C12-393 : une personne sans la consultation HACCP ne prive pas la société de son résumé", async () => {
    await db.delete(schema.notificationDeliveries);
    await db.delete(schema.emailOutbox);
    const userId = await createUser({
      email: "sans.vue@test.local",
      displayName: "Sans vue",
      password: "tulipe-wagon-marbre-41",
    });
    const M = schema.memberships;
    const [m] = await db
      .insert(M)
      .values({ userId, organizationId: A.org.id, role: "director", permissionsRemoved: ["haccp.view"] })
      .returning({ id: M.id });
    try {
      expect(await runWeeklyHaccpDigest(NOW)).toEqual({ organizations: 1, recipients: 1 });
    } finally {
      await db.delete(M).where(eq(M.id, m!.id));
    }
  });

  it("module HACCP fermé : aucun résumé", async () => {
    await db.delete(schema.notificationDeliveries);
    await db
      .update(schema.organizations)
      .set({ modulePacks: ["rh"] })
      .where(eq(schema.organizations.id, A.org.id));
    expect(await runWeeklyHaccpDigest(NOW)).toEqual({ organizations: 0, recipients: 0 });
  });
});
