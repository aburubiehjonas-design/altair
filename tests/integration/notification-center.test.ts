import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { loadAccessContext } from "@/lib/services/core/access";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { NotificationError, membersWith } from "@/lib/services/core/notification-commun";
import { deliverPendingPush, pushKeys } from "@/lib/services/core/notification-envois";
import {
  forgetNativeDevice,
  removePushSubscription,
  saveNativePushSubscription,
  savePushSubscription,
} from "@/lib/services/core/notification-appareils";
import { dispatchNotification, listDeliveries, purgeOldDeliveries } from "@/lib/services/core/notification-center";
import { getPreferences, setNotificationPhone, setPreference } from "@/lib/services/core/notification-preferences";
import { listTemplates, resetTemplate, saveTemplate } from "@/lib/services/core/notification-modeles";
import { sendTestNotification } from "@/lib/services/core/notification-essai";
import { notify } from "@/lib/services/core/feedback";
import { sentPushLog } from "@/lib/notify/push";
import { sentNativeLog } from "@/lib/notify/native-push";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";
import { withTenant } from "@/lib/db/tenant";
import { textForMember } from "@/lib/services/core/company-mail";
import { companyKey } from "@/lib/notify/company-link";

let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let staff: AccessContext;
const META = { ip: "203.0.113.61", userAgent: "vitest" };
const D = schema.notificationDeliveries;
const sub = (n: number) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/abc${n}`,
  keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
  label: "Chrome sur Android",
});
const connectMail = (organizationId: string) =>
  db.insert(schema.integrationConnections).values({
    organizationId,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: "https://altair.example" },
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Notif");
  B = await makeTenant("Autre");
  const r = await inviteMember(A.ctx, {
    name: "Sam Serveur",
    email: "sam.notif@test.local",
    role: "staff",
    allEstablishments: true,
  });
  staff = (await loadAccessContext((await acceptInvite(r.token!, "UnTresBonMotDePasse-42", META)).userId, A.org.id))!;
});
afterAll(async () => {
  await pool.end();
});

describe("centre de notifications", () => {
  it("cloche par défaut ; e-mail « indisponible » sans boîte Gmail ; historique sans texte complet", async () => {
    const r = await dispatchNotification(db, A.org.id, [staff.userId], {
      category: "planning",
      title: "Planning publié : semaine du 07/12",
      body: "35 h prévues.",
      href: "/moi",
    });
    expect(r).toEqual({ inApp: 1, email: 0, push: 0, sms: 0 });
    const h = await listDeliveries(staff);
    expect(h.map((x) => [x.channel, x.status]).sort()).toEqual([
      ["email", "indisponible"],
      ["in_app", "envoye"],
    ]);
    expect(h[0]!.title).toBe("Planning publié : semaine du 07/12");
  });

  it("page retirée : la notification part sans lien ; une page ouverte garde le sien", async () => {
    for (const [href, kept] of [
      ["/alertes", null],
      ["/taches?x=1", null],
      ["/haccp/temperatures?e=1", "/haccp/temperatures?e=1"],
    ] as const) {
      await dispatchNotification(db, A.org.id, [staff.userId], { category: "planning", title: `Lien ${href}`, href });
      const [n] = await db
        .select()
        .from(schema.notifications)
        .where(eq(schema.notifications.title, `Lien ${href}`));
      expect(n!.href).toBe(kept);
    }
  });

  it("ignore les identifiants hors de l'organisation (isolation)", async () => {
    const r = await dispatchNotification(db, A.org.id, [B.userId], { category: "planning", title: "Fuite ?" });
    expect(r.inApp).toBe(0);
    expect(await db.select().from(schema.notifications).where(eq(schema.notifications.userId, B.userId))).toHaveLength(
      0,
    );
  });

  it("préférences : e-mail coupé par la personne, refus des canaux non réglables", async () => {
    await connectMail(A.org.id);
    await setPreference(staff, { category: "planning", channel: "email", enabled: false });
    const r = await dispatchNotification(db, A.org.id, [staff.userId], {
      category: "planning",
      title: "Planning modifié",
    });
    expect(r.email).toBe(0);
    await expect(setPreference(staff, { category: "rapports", channel: "email", enabled: true })).rejects.toThrow(
      NotificationError,
    );
    await expect(setPreference(staff, { category: "systeme", channel: "in_app", enabled: false })).rejects.toThrow(
      NotificationError,
    );
    await expect(setPreference(staff, { category: "nimporte", channel: "push", enabled: true })).rejects.toThrow(
      NotificationError,
    );
    const p = await getPreferences(staff);
    expect(p.categories.find((c) => c.code === "planning")!.channels.find((c) => c.channel === "email")!.enabled).toBe(
      false,
    );
    expect(p.mailActive).toBe(true);
    await setPreference(staff, { category: "planning", channel: "email", enabled: true });
  });

  it("e-mail d'une personne de deux sociétés : ses liens ouvrent la société de l'alerte, isolation comprise", async () => {
    await db.delete(schema.emailOutbox);
    const send = () =>
      withTenant(A.org.id, () =>
        dispatchNotification(db, A.org.id, [staff.userId], {
          category: "planning",
          title: "Planning publié",
          href: "/moi",
          email: ({ cfg }) => ({ subject: "Planning", text: `Voir ${cfg.appUrl}/mon-planning?date=2026-12-21` }),
        }),
      );
    const text = async () => {
      const [m] = await db.select().from(schema.emailOutbox).orderBy(desc(schema.emailOutbox.createdAt)).limit(1);
      return m!.text;
    };
    await send();
    expect(await text()).not.toContain("soc=");
    await db.insert(schema.memberships).values({ organizationId: B.org.id, userId: staff.userId, role: "staff" });
    await send();
    const soc = `soc=${A.org.id}.${companyKey(A.org.id)}`;
    expect(await text()).toBe(
      `Voir https://altair.example/mon-planning?date=2026-12-21&${soc}\n\n—\nChoisir les e-mails que je reçois : https://altair.example/notifications/preferences?${soc}`,
    );
    // Texte par défaut : la société est nommée, comme sur le téléphone.
    await withTenant(A.org.id, () =>
      dispatchNotification(db, A.org.id, [staff.userId], { category: "planning", title: "Shift", body: "Lundi" }),
    );
    expect(await text()).toContain(`${A.org.name} · Lundi`);
    // Rapports et analyses envoyés hors du centre : même règle, à un membre seulement.
    const report = { text: "Voir https://altair.example/haccp", appUrl: "https://altair.example" };
    const written = (to: string) => withTenant(A.org.id, () => textForMember(db, A.org.id, { ...report, to }));
    expect(await written("Sam.Notif@test.local")).toBe(`${report.text}?${soc}`);
    expect(await written("fournisseur@test.local")).toBe(report.text);
    await db
      .delete(schema.memberships)
      .where(and(eq(schema.memberships.organizationId, B.org.id), eq(schema.memberships.userId, staff.userId)));
    await db.delete(schema.emailOutbox);
    expect(await written("sam.notif@test.local")).toBe(report.text);
  });

  it("e-mail : modèle par défaut, contenu du module, puis modèle de l'organisation qui l'emporte", async () => {
    await dispatchNotification(db, A.org.id, [staff.userId], {
      category: "planning",
      title: "Titre A",
      body: "Détail",
      href: "/moi",
      email: ({ firstName, link }) => ({ subject: `Pour ${firstName}`, text: `Lien ${link}` }),
    });
    let [m] = await db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.toEmail, "sam.notif@test.local"))
      .orderBy(schema.emailOutbox.createdAt);
    expect(m!.subject).toBe("Pour Sam");
    // Le lien porte l'alerte : l'ouvrir la marque comme lue (tour 29).
    expect(m!.text.replace(/\?avis=[0-9a-f-]{36}/, "")).toBe(
      "Lien https://altair.example/moi\n\n—\nChoisir les e-mails que je reçois : https://altair.example/notifications/preferences",
    );
    await expect(
      saveTemplate(staff, { category: "planning", channel: "email", subject: "x", body: "y" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      saveTemplate(A.ctx, { category: "planning", channel: "email", subject: "{{titre}}", body: "{{secret}}" }),
    ).rejects.toThrow(/Variable inconnue/);
    await saveTemplate(A.ctx, {
      category: "planning",
      channel: "email",
      subject: "[{{organisation}}] {{titre}}",
      body: "Salut {{prenom}} : {{message}} {{lien}}",
    });
    await db.delete(schema.emailOutbox);
    await dispatchNotification(db, A.org.id, [staff.userId], {
      category: "planning",
      title: "Titre B",
      body: "Détail B",
      href: "/moi",
      email: () => ({ subject: "ignoré", text: "ignoré" }),
    });
    [m] = await db.select().from(schema.emailOutbox);
    // v0.569 : personnalisation des modèles retirée, le texte par défaut part même si un modèle avait été enregistré.
    expect(m!.subject).toBe("ignoré");
    expect(m!.text).toMatch(/^ignoré\n\n—\nChoisir les e-mails/);
    const t = await listTemplates(A.ctx);
    expect(t.find((c) => c.code === "planning")!.channels.find((c) => c.channel === "email")!.custom).toBe(true);
    await resetTemplate(A.ctx, "planning", "email");
    expect(
      (await listTemplates(A.ctx)).find((c) => c.code === "planning")!.channels.find((c) => c.channel === "email")!
        .custom,
    ).toBe(false);
    const h = await listDeliveries(staff, { channel: "email" });
    expect(h[0]!.status).toBe("en_attente");
  });

  it("push : appareil enregistré, envoi après coup (transport simulé), appareil désinscrit supprimé", async () => {
    await expect(savePushSubscription(staff, { ...sub(0), endpoint: "https://127.0.0.1/x" })).rejects.toThrow(
      NotificationError,
    );
    await expect(savePushSubscription(staff, { ...sub(0), endpoint: "http://fcm.googleapis.com/x" })).rejects.toThrow(
      NotificationError,
    );
    const id = await savePushSubscription(staff, sub(1));
    await savePushSubscription(staff, sub(2));
    const keys = await pushKeys();
    expect(keys?.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    const [ps] = await db.select().from(schema.platformSettings);
    expect(ps!.vapidPrivateEnc).not.toContain(keys!.privateKey);
    expect((await pushKeys())!.publicKey).toBe(keys!.publicKey);
    const r = await dispatchNotification(db, A.org.id, [staff.userId], {
      category: "absences",
      title: "Absence acceptée",
      body: "Le 12/12",
      href: "/moi/profil",
    });
    expect(r.push).toBe(2);
    sentPushLog.length = 0;
    const out = await deliverPendingPush();
    expect(out).toEqual({ sent: 2, failed: 0 });
    expect(sentPushLog.map((x) => x.payload)).toMatchObject([
      {
        title: "Absence acceptée",
        body: "Le 12/12",
        href: "/moi/profil",
        tag: expect.stringMatching(/^absences-[0-9a-f]{16}$/),
        level: "normal",
      },
      {
        title: "Absence acceptée",
        body: "Le 12/12",
        href: "/moi/profil",
        tag: expect.stringMatching(/^absences-[0-9a-f]{16}$/),
        level: "normal",
      },
    ]);
    const rows = await db
      .select()
      .from(D)
      .where(and(eq(D.channel, "push"), eq(D.userId, staff.userId)));
    expect(rows.every((x) => x.status === "envoye" && x.payload === null)).toBe(true);
    expect(await deliverPendingPush()).toEqual({ sent: 0, failed: 0 });
    // Un autre membre ne peut pas retirer l'appareil de Sam.
    await expect(removePushSubscription(A.ctx, id)).rejects.toThrow(NotificationError);
    await removePushSubscription(staff, id);
    expect((await getPreferences(staff)).devices).toHaveLength(1);
    // Appareil retiré avant l'envoi : échec propre.
    await dispatchNotification(db, A.org.id, [staff.userId], { category: "absences", title: "X" });
    await db.delete(schema.pushSubscriptions);
    expect(await deliverPendingPush()).toEqual({ sent: 0, failed: 1 });
  });

  it("push des applications des stores : jeton Android et iPhone, envoi simulé, un appareil partagé suit la personne connectée", async () => {
    const fcm = "f".repeat(20) + ":APA91b" + "x".repeat(140);
    const apns = "ab".repeat(32);
    await expect(
      saveNativePushSubscription(staff, { platform: "android", token: "trop-court".repeat(7), app: "haccp" }),
    ).rejects.toThrow(NotificationError);
    await expect(saveNativePushSubscription(staff, { platform: "ios", token: apns, app: "inconnue" })).rejects.toThrow(
      NotificationError,
    );
    await expect(
      saveNativePushSubscription(staff, { platform: "ios", token: "zz".repeat(32), app: "haccp" }),
    ).rejects.toThrow(NotificationError);
    await saveNativePushSubscription(staff, { platform: "android", token: fcm, app: "planning" });
    await saveNativePushSubscription(staff, { platform: "ios", token: apns.toUpperCase(), app: "haccp" });
    // Même jeton renvoyé à l'ouverture suivante : pas de doublon.
    await saveNativePushSubscription(staff, { platform: "ios", token: apns, app: "haccp" });
    const devices = (await getPreferences(staff)).devices;
    expect(devices.map((d) => [d.label, d.endpointHint]).sort()).toEqual([
      ["ALTAIR - HACCP sur iPhone/iPad", "application des stores"],
      ["ALTAIR - PLANNING sur Android", "application des stores"],
    ]);
    const ends = (
      await db
        .select({ e: schema.pushSubscriptions.endpoint })
        .from(schema.pushSubscriptions)
        .where(eq(schema.pushSubscriptions.userId, staff.userId))
    )
      .map((x) => x.e)
      .sort();
    expect(ends).toEqual([`apns:fr.ajm.altair.haccp:${apns}`, `fcm:${fcm}`]);
    sentNativeLog.length = 0;
    await dispatchNotification(db, A.org.id, [staff.userId], {
      category: "hygiene",
      kind: "haccp_en_retard",
      title: "Relevé en retard",
      body: "Chambre froide",
      // Page d'aucune application : les deux sont prévenues (sinon, seulement l'application qui contient la page).
      href: "/profil",
    });
    // Base indisponible juste après le premier envoi : noté ensuite, jamais renvoyé (C16-187).
    await db.execute(sql`create sequence essai_push_note`);
    await db.execute(sql`create function essai_push_note() returns trigger language plpgsql as $$
      begin if nextval('essai_push_note') = 1 then raise exception 'base indisponible'; end if; return new; end $$`);
    await db.execute(sql`create trigger essai_push_note before update on notification_deliveries for each row
      when (new.status = 'envoye' and new.channel = 'push') execute function essai_push_note()`);
    try {
      expect(await deliverPendingPush()).toEqual({ sent: 2, failed: 0 });
      expect(await deliverPendingPush(db, new Date(Date.now() + 5 * 60_000))).toEqual({ sent: 0, failed: 0 });
    } finally {
      await db.execute(sql`drop trigger essai_push_note on notification_deliveries`);
      await db.execute(sql`drop function essai_push_note()`);
      await db.execute(sql`drop sequence essai_push_note`);
    }
    expect(sentNativeLog.map((x) => x.target).sort((a, b) => a.kind.localeCompare(b.kind))).toEqual([
      { kind: "apns", topic: "fr.ajm.altair.haccp", token: apns },
      { kind: "fcm", token: fcm },
    ]);
    expect(sentNativeLog[0]!.payload).toMatchObject({
      title: "Relevé en retard",
      href: "/profil",
      tag: expect.stringMatching(/^hygiene-/),
      level: "urgent",
    });
    // Téléphone passé à une autre société (SEC-08) : l'ancienne ligne est retirée, isolation active comprise.
    await withTenant(B.ctx.organizationId, () =>
      saveNativePushSubscription(B.ctx, { platform: "android", token: fcm, app: "planning" }),
    );
    expect((await getPreferences(staff)).devices).toHaveLength(1);
    const moved = await db
      .select({ o: schema.pushSubscriptions.organizationId })
      .from(schema.pushSubscriptions)
      .where(eq(schema.pushSubscriptions.endpoint, `fcm:${fcm}`));
    expect(moved).toEqual([{ o: B.ctx.organizationId }]);
    // Téléphone partagé : le jeton passe au gérant qui se connecte ensuite.
    const shared = await saveNativePushSubscription(A.ctx, { platform: "android", token: fcm, app: "planning" });
    expect((await getPreferences(staff)).devices).toHaveLength(1);
    // Déconnexion du gérant sur ce téléphone (APP-05) : son jeton est oublié, jamais celui d'une autre personne.
    expect(await forgetNativeDevice(shared, staff.userId)).toBe(false);
    expect(await forgetNativeDevice(shared, A.ctx.userId)).toBe(true);
    expect(await forgetNativeDevice(shared, A.ctx.userId)).toBe(false);
    expect(await forgetNativeDevice("pas-un-id", A.ctx.userId)).toBe(false);
    expect((await getPreferences(A.ctx)).devices).toHaveLength(0);
    const [trace] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, shared), eq(schema.auditLog.action, "notification.device_remove")));
    expect(trace!.userId).toBe(A.ctx.userId);
    await db.delete(schema.pushSubscriptions);
  });

  it("SMS : simulé, numéro masqué dans l'historique, rien sans numéro", async () => {
    await setPreference(staff, { category: "planning", channel: "sms", enabled: true });
    let r = await dispatchNotification(db, A.org.id, [staff.userId], { category: "planning", title: "Sans numéro" });
    expect(r.sms).toBe(0);
    await expect(setNotificationPhone(staff, "123")).rejects.toThrow(NotificationError);
    expect(await setNotificationPhone(staff, "06 12 34 56 78")).toBe("+33612345678");
    r = await dispatchNotification(db, A.org.id, [staff.userId], { category: "planning", title: "Avec numéro" });
    expect(r.sms).toBe(1);
    const [h] = await listDeliveries(staff, { channel: "sms" });
    expect(h!.status).toBe("simule");
    expect(h!.target).toBe("+33 •• •• 78");
    expect(JSON.stringify(await db.select().from(D))).not.toContain("612345678");
    expect(await setNotificationPhone(staff, "")).toBeNull();
  });

  it("module fermé par le restaurant : plus aucune notification de ce sujet", async () => {
    await notify(db, A.org.id, [staff.userId], { kind: "avis_alerte", title: "Avis : module fermé" });
    const rows = await db.select().from(D).where(eq(D.title, "Avis : module fermé"));
    expect(rows).toHaveLength(0);
    // Une table annulée par le client reste à savoir.
    await notify(db, A.org.id, [staff.userId], { kind: "reservation_annulee_client", title: "Table annulée" });
    expect(await db.select().from(D).where(eq(D.title, "Table annulée"))).not.toHaveLength(0);
  });

  it("modules branchés : notify (idées, avis, réservations) passe par les préférences", async () => {
    await setPreference(staff, { category: "idees", channel: "in_app", enabled: false });
    await notify(db, A.org.id, [staff.userId], {
      kind: "feedback_reponse",
      title: "Réponse à votre idée",
    });
    const n = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, staff.userId), eq(schema.notifications.kind, "feedback_reponse")));
    expect(n).toHaveLength(0);
    const [d] = await listDeliveries(staff, { channel: "in_app" });
    expect([d!.category, d!.status]).toEqual(["Mes demandes à ALTAIR", "desactive"]);
  });

  it("essai, droits sur l'historique d'équipe, destinataires par droit, purge à 180 jours", async () => {
    const t = await sendTestNotification(staff);
    expect(t.inApp).toBe(1);
    await expect(listDeliveries(staff, { all: true })).rejects.toThrow(PermissionDeniedError);
    const all = await listDeliveries(A.ctx, { all: true });
    expect(all.some((x) => x.who === "Sam Serveur")).toBe(true);
    expect(await listDeliveries(B.ctx, { all: true })).toHaveLength(0);
    expect(await membersWith(db, A.org.id, "team.manage")).toEqual([A.userId]);
    expect(await membersWith(db, A.org.id, "team.manage", null, A.userId)).toEqual([]);
    const before = (await db.select().from(D)).length;
    expect(await purgeOldDeliveries(new Date(Date.now() + 181 * 86_400_000))).toBe(before);
  });
});
