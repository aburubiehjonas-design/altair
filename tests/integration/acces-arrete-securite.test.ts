import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { noteLoginDevice } from "@/lib/services/account/login-devices";
import { noticeAccountChange } from "@/lib/services/account/security-alerts";
import { noticeOwners } from "@/lib/services/account/owner-notices";
import { enqueueMail } from "@/lib/services/core/mail";
import { deliverOutbox } from "@/lib/services/core/mail-envoi";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { deliverPendingPush } from "@/lib/services/core/notification-envois";
import { connectPlatformMailbox, makeTenant, resetTestDatabase } from "./helpers";

// Accès arrêté faute d'abonnement (C16-158) : on s'y connecte encore pour s'abonner, la sécurité du compte doit donc prévenir.
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
const O = schema.organizations,
  N = schema.notifications,
  E = schema.emailOutbox,
  D = schema.notificationDeliveries;
const meta = { ip: "192.0.2.7", userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36" };

beforeEach(async () => {
  await resetTestDatabase();
  const p = await makeTenant("Plateforme");
  await db.update(O).set({ isTest: true }).where(eq(O.id, p.org.id));
  await connectPlatformMailbox(p.org.id);
});
afterAll(async () => {
  await pool.end();
});

const stop = (t: Tenant, set: Partial<typeof O.$inferInsert> = { serviceStoppedAt: new Date() }) =>
  db.update(O).set(set).where(eq(O.id, t.org.id));
const change = (userId: string) =>
  db.transaction((tx) => noticeAccountChange(tx, userId, { kind: "mot_de_passe" }, meta));
const bell = async (t: Tenant) =>
  (await db.select({ kind: N.kind }).from(N).where(eq(N.organizationId, t.org.id))).map((x) => x.kind).sort();
const mails = (t: Tenant) =>
  db.select({ kind: E.kind, status: E.status }).from(E).where(eq(E.organizationId, t.org.id)).orderBy(E.kind);

describe("accès arrêté faute d'abonnement", () => {
  it("connexion inconnue, mot de passe changé, abonnement signé : cloche, téléphone et e-mail partent, le reste attend", async () => {
    const t = await makeTenant("Arrete");
    const other = { kind: "planning", to: "salarie@example.com", subject: "Planning", text: "…" };
    expect(
      await enqueueMail(db, t.org.id, other, {
        address: "a@b.fr",
        senderName: "x",
        appUrl: "https://altair.example",
        via: "plateforme",
      }),
    ).toBe(true);
    await db.insert(schema.pushSubscriptions).values({
      organizationId: t.org.id,
      userId: t.userId,
      endpoint: "https://fcm.googleapis.com/fcm/send/arrete",
      p256dh: "x",
      auth: "y",
      label: "Chrome",
    });
    await stop(t);
    await noteLoginDevice(t.userId, null, meta);
    expect(await noteLoginDevice(t.userId, null, meta)).toMatchObject({ alerted: true, mailOrganizationId: t.org.id });
    expect(await change(t.userId)).toBe(t.org.id);
    await noticeOwners(db, t.org.id, {
      kind: "mandat_signe",
      title: "Abonnement à ALTAIR signé",
      body: "Prélèvements.",
      href: "/administration/abonnement",
    });
    const kinds = ["compte_mot_de_passe", "connexion_nouvel_appareil", "mandat_signe"];
    expect(await bell(t)).toEqual(kinds);
    await deliverOutbox(t.org.id);
    expect(await mails(t)).toEqual([
      ...kinds.map((kind) => ({ kind, status: "envoye" })),
      { kind: "planning", status: "en_attente" },
    ]);
    await deliverPendingPush();
    const pushes = await db
      .select({ error: D.error })
      .from(D)
      .where(and(eq(D.organizationId, t.org.id), eq(D.channel, "push")));
    expect(pushes).toHaveLength(3);
    expect(pushes.map((p) => p.error)).not.toContain("Accès retiré avant l'envoi.");
    // Le travail de l'équipe, lui, reste silencieux.
    const r = await dispatchNotification(db, t.org.id, [t.userId], {
      category: "haccp",
      title: "Relevé en retard",
      body: "",
    });
    expect(r).toMatchObject({ inApp: 0, email: 0, push: 0 });
  });

  it("personne de deux sociétés : l'alerte passe par celle qui fonctionne ; société suspendue : rien", async () => {
    const [old, open] = [await makeTenant("Ancienne"), await makeTenant("Ouverte")];
    await db.insert(schema.memberships).values({
      organizationId: open.org.id,
      userId: old.userId,
      role: "manager",
      allEstablishments: true,
    });
    await stop(old);
    expect(await change(old.userId)).toBe(open.org.id);
    expect(await bell(old)).toEqual([]);
    await stop(open, { suspendedAt: new Date() });
    expect(await change(old.userId)).toBe(old.org.id);
    await stop(old, { suspendedAt: new Date() });
    expect(await change(old.userId)).toBeNull();
  });
});
