import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, ne, sql, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { removeMember } from "@/lib/services/account/members";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { changePassword } from "@/lib/services/account/account";
import { completePasswordReset, createResetToken } from "@/lib/services/account/password-reset";
import { loadAccessContext } from "@/lib/services/core/access";
import { deliverPendingPush } from "@/lib/services/core/notification-envois";
import {
  dispatchNotification,
  settleNotifications,
  purgeOldNotifications,
} from "@/lib/services/core/notification-center";
import { getPreferences, setPreference } from "@/lib/services/core/notification-preferences";
import {
  keepPushDevice,
  pushNeedsRenewal,
  removePushSubscription,
  replacePushSubscription,
  savePushSubscription,
} from "@/lib/services/core/notification-appareils";
import { sendTestNotification } from "@/lib/services/core/notification-essai";
import {
  deleteNotifications,
  doneOnDevice,
  listNotifications,
  markNotificationsRead,
  markTouchedNotification,
  nothingToRead,
  unreadNotificationCount,
} from "@/lib/services/core/feedback";
import { groupNotifications } from "@/lib/notifications/group";
import * as push from "@/lib/notify/push";
import { pushTag } from "@/lib/notify/priority";
import { sentPushLog } from "@/lib/notify/push";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { deliverOutbox } from "@/lib/services/core/mail-envoi";
import { seal } from "@/lib/auth/secret-box";
import type { AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Audit 360°, chantier 16 : ce que les notifications faisaient mal avant la v0.901. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let staff: AccessContext;
const N = schema.notifications;
const D = schema.notificationDeliveries;
const S = schema.pushSubscriptions;
const web = (n: string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${n}`,
  keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
  label: "Chrome sur Windows",
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Notif360", "owner", ["haccp", "rh", "achats", "marketing"]);
  B = await makeTenant("Autre360", "owner", ["haccp", "rh", "achats", "marketing"]);
  const r = await inviteMember(A.ctx, {
    name: "Sam Serveur",
    email: "sam.360@test.local",
    role: "staff",
    allEstablishments: true,
  });
  const me = await acceptInvite(r.token!, "UnTresBonMotDePasse-42", { ip: "203.0.113.61", userAgent: "vitest" });
  staff = (await loadAccessContext(me.userId, A.org.id))!;
});
beforeEach(async () => {
  await db.delete(D);
  await db.delete(N);
  await db.delete(S);
  await db.delete(schema.notificationPreferences);
  sentPushLog.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  process.env.ALTAIR_PUSH_NIGHT = "off";
});
afterAll(async () => {
  await pool.end();
});

const alert = (title: string, kind = "temperature_hors_plage") =>
  dispatchNotification(db, A.org.id, [staff.userId], { category: "hygiene", kind, title, href: "/haccp" });

describe("doublons", () => {
  it("la même alerte deux fois de suite n'arrive qu'une fois ; une autre alerte arrive", async () => {
    await alert("Frigo 1 hors plage");
    await alert("Frigo 1 hors plage");
    await alert("Frigo 2 hors plage");
    expect((await listNotifications(staff)).items.map((n) => n.title).sort()).toEqual([
      "Frigo 1 hors plage",
      "Frigo 2 hors plage",
    ]);
  });
  it("plus de 10 minutes après, elle est renvoyée : le problème dure", async () => {
    await alert("Frigo 1 hors plage");
    await db.update(N).set({ createdAt: new Date(Date.now() - 11 * 60_000) });
    await alert("Frigo 1 hors plage");
    expect((await listNotifications(staff)).total).toBe(2);
  });
});

describe("contre-audit", () => {
  it("deux changements de planning au même texte : les deux partent, l'e-mail porte les vrais horaires", async () => {
    const change = (hours: string) =>
      dispatchNotification(db, A.org.id, [staff.userId], {
        category: "planning",
        title: "Planning modifié : semaine du 21/12",
        body: "Jours changés : lundi. 35 h prévues.",
        href: "/mon-planning",
        email: () => ({ subject: "Planning modifié", text: hours }),
      });
    await change("lundi 10 h à 18 h");
    await change("lundi 11 h à 19 h");
    expect((await listNotifications(staff)).total).toBe(2);
  });
  it("téléphone passé à un autre compte : ce qui attendait pour l'ancien ne s'y affiche pas", async () => {
    await savePushSubscription(staff, web("partage"));
    await alert("Écart de Sam", "ecart_en_retard");
    await savePushSubscription(A.ctx, web("partage"));
    expect(await deliverPendingPush()).toEqual({ sent: 0, failed: 1 });
    expect(sentPushLog).toHaveLength(0);
  });
  it("une urgence prévient toutes les applications, le reste seulement la bonne", async () => {
    const { saveNativePushSubscription } = await import("@/lib/services/core/notification-appareils");
    await saveNativePushSubscription(staff, { platform: "ios", token: "a".repeat(64), app: "haccp" });
    await saveNativePushSubscription(staff, { platform: "ios", token: "b".repeat(64), app: "planning" });
    expect((await alert("Chambre froide hors plage")).push).toBe(2);
    expect((await alert("Thermomètre à vérifier", "thermometre_a_verifier")).push).toBe(1);
  });
  it("horaires changés pour demain matin : envoyés même la nuit", async () => {
    await savePushSubscription(staff, web("demain"));
    process.env.ALTAIR_PUSH_NIGHT = "on";
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T01:10:00Z") });
    const n = { category: "planning", title: "Planning modifié", href: "/mon-planning" };
    await dispatchNotification(db, A.org.id, [staff.userId], { ...n, nightOk: true });
    await dispatchNotification(db, A.org.id, [staff.userId], { ...n, title: "Planning publié" });
    await deliverPendingPush();
    expect(sentPushLog.map((x) => x.payload.title)).toEqual(["Planning modifié"]);
  });
});

describe("silence de la nuit", () => {
  it("alerte du soir dont l'envoi glisse dans la nuit : 7 h, sauf urgence et changement attendu (tour 34)", async () => {
    process.env.ALTAIR_PUSH_NIGHT = "on";
    await savePushSubscription(staff, web("soir"));
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T21:58:00Z") });
    await alert("Écart du soir", "acces_conserve");
    await alert("Écart lu", "acces_conserve");
    await alert("Chambre froide hors plage");
    await dispatchNotification(db, A.org.id, [staff.userId], { category: "planning", title: "Demain", nightOk: true });
    // Serveur redémarré à 1 h.
    vi.setSystemTime(new Date("2026-12-23T00:00:00Z"));
    expect(await deliverPendingPush()).toEqual({ sent: 2, failed: 0 });
    expect(sentPushLog.map((x) => x.payload.title).sort()).toEqual(["Chambre froide hors plage", "Demain"]);
    const [read] = await db.select().from(N).where(eq(N.title, "Écart lu"));
    await markNotificationsRead(staff, [read!.id]);
    vi.setSystemTime(new Date("2026-12-23T06:01:00Z"));
    await deliverPendingPush();
    expect(sentPushLog.map((x) => x.payload.title).slice(2)).toEqual(["Écart du soir"]);
  });
  const night = () => {
    process.env.ALTAIR_PUSH_NIGHT = "on";
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T01:10:00Z") });
  };
  it("à 2 h, une relance attend 7 h ; une température hors plage part tout de suite", async () => {
    await savePushSubscription(staff, web("nuit"));
    night();
    await alert("Écart toujours ouvert", "ecart_en_retard");
    await alert("Chambre froide hors plage");
    await deliverPendingPush();
    expect(sentPushLog.map((x) => x.payload.title)).toEqual(["Chambre froide hors plage"]);
    expect((await listNotifications(staff)).total).toBe(2);
    vi.setSystemTime(new Date("2026-12-23T06:01:00Z"));
    await deliverPendingPush();
    expect(sentPushLog.map((x) => x.payload.title)).toContain("Écart toujours ouvert");
  });
  it("au matin : ni ce qui est déjà lu, ni ce qui est supprimé", async () => {
    await savePushSubscription(staff, web("lu"));
    night();
    for (const t of ["Lue", "Supprimée", "Restée"]) await alert(t, "ecart_en_retard");
    const id = async (t: string) => (await db.select().from(N).where(eq(N.title, t)))[0]!.id;
    await markNotificationsRead(staff, [await id("Lue")]);
    await deleteNotifications(staff, [await id("Supprimée")]);
    vi.setSystemTime(new Date("2026-12-23T06:01:00Z"));
    expect(await deliverPendingPush()).toEqual({ sent: 1, failed: 0 });
    expect(sentPushLog.map((x) => x.payload.title)).toEqual(["Restée"]);
    // Ce qui a été retenu exprès n'est pas montré comme une panne de l'appareil.
    await db.update(S).set({ lastSuccessAt: null });
    expect((await getPreferences(staff)).devices.map((d) => d.issue)).toEqual([null]);
  });
  it("au matin : plus de trois sur un appareil n'en font qu'une, toutes restent dans la cloche", async () => {
    await savePushSubscription(staff, web("lot"));
    night();
    for (const t of ["Un", "Deux", "Trois", "Quatre", "Cinq"]) await alert(t, "ecart_en_retard");
    vi.setSystemTime(new Date("2026-12-23T06:01:00Z"));
    expect(await deliverPendingPush()).toEqual({ sent: 1, failed: 0 });
    expect(sentPushLog[0]!.payload).toMatchObject({
      title: "5 notifications de la nuit",
      body: "Un · Deux · Trois et 2 autres",
      level: "normal",
    });
    expect(await unreadNotificationCount(staff)).toBe(5);
    expect(await deliverPendingPush()).toEqual({ sent: 0, failed: 0 });
  });
  it("quatre commandes récurrentes préparées ensemble : le téléphone sonne une fois (C16-300)", async () => {
    await savePushSubscription(staff, web("recurrentes"));
    process.env.ALTAIR_PUSH_NIGHT = "on";
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T07:00:00Z") });
    for (const n of [1, 2, 3, 4]) await alert(`Commande récurrente prête à relire : ${n}`, "commande_recurrente");
    expect(await deliverPendingPush()).toEqual({ sent: 0, failed: 0 });
    vi.setSystemTime(new Date("2026-12-23T07:10:01Z"));
    expect(await deliverPendingPush()).toEqual({ sent: 1, failed: 0 });
    expect(sentPushLog[0]!.payload.title).toBe("4 rappels à voir");
    expect((await db.select().from(N).where(eq(N.kind, "commande_recurrente"))).filter((n) => !n.readAt)).toHaveLength(
      4,
    );
  });
  it("rappels du jour : trois sujets de la même passe ne sonnent qu'une fois ; une température n'attend pas (C16-120)", async () => {
    await savePushSubscription(staff, web("rappels"));
    process.env.ALTAIR_PUSH_NIGHT = "on";
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T07:00:00Z") });
    for (const [i, k] of ["entretien_a_suivre", "formation_hygiene", "thermometre_a_verifier"].entries()) {
      vi.setSystemTime(new Date(Date.parse("2026-12-23T07:00:00Z") + i * 60_000));
      await alert(`Rappel ${i + 1}`, k);
    }
    await alert("Chambre froide hors plage");
    await deliverPendingPush();
    expect(sentPushLog.map((x) => x.payload.title)).toEqual(["Chambre froide hors plage"]);
    vi.setSystemTime(new Date("2026-12-23T07:10:01Z"));
    expect(await deliverPendingPush()).toEqual({ sent: 1, failed: 0 });
    expect(sentPushLog[1]!.payload).toMatchObject({
      title: "3 rappels à voir",
      body: "Rappel 1 · Rappel 2 · Rappel 3",
      href: "/haccp",
      level: "normal",
    });
    expect(await unreadNotificationCount(staff)).toBe(4);
    vi.setSystemTime(new Date("2026-12-23T08:00:00Z"));
    expect(await deliverPendingPush()).toEqual({ sent: 0, failed: 0 });
    // Deux rappels : chacun garde son texte et sa page. Un rappel lu entre-temps ne sonne pas.
    for (const t of ["A", "B", "C"]) await alert(t, "entretien_a_suivre");
    await markNotificationsRead(staff, [(await db.select().from(N).where(eq(N.title, "C")))[0]!.id]);
    vi.setSystemTime(new Date("2026-12-23T08:10:01Z"));
    expect(await deliverPendingPush()).toEqual({ sent: 2, failed: 0 });
    expect(
      sentPushLog
        .slice(2)
        .map((x) => x.payload.title)
        .sort(),
    ).toEqual(["A", "B"]);
  });
  it("la personne peut l'arrêter pour elle", async () => {
    await savePushSubscription(staff, web("nuit2"));
    expect((await getPreferences(staff)).quietNight).toBe(true);
    await setPreference(staff, { category: "nuit", channel: "push", enabled: false });
    expect((await getPreferences(staff)).quietNight).toBe(false);
    night();
    await alert("Écart toujours ouvert", "ecart_en_retard");
    await deliverPendingPush();
    expect(sentPushLog).toHaveLength(1);
  });
  it("seul le canal téléphone existe pour ce réglage", async () => {
    await expect(setPreference(staff, { category: "nuit", channel: "email", enabled: true })).rejects.toThrow();
  });
});

describe("accès retiré avant l'envoi", () => {
  it("une alerte de nuit gardée jusqu'au matin n'arrive plus à une personne partie", async () => {
    const r = await inviteMember(A.ctx, {
      name: "Léa Partie",
      email: "lea.360@test.local",
      role: "staff",
      allEstablishments: true,
    });
    const me = await acceptInvite(r.token!, "UnTresBonMotDePasse-42", { ip: "203.0.113.62", userAgent: "vitest" });
    const lea = (await loadAccessContext(me.userId, A.org.id))!;
    await savePushSubscription(lea, web("lea"));
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T01:00:00Z") });
    process.env.ALTAIR_PUSH_NIGHT = "on";
    await dispatchNotification(db, A.org.id, [lea.userId], { category: "planning", title: "Planning publié" });
    const M = schema.memberships;
    const [m] = await db
      .select()
      .from(M)
      .where(and(eq(M.organizationId, A.org.id), eq(M.userId, lea.userId)));
    vi.setSystemTime(new Date("2026-12-24T08:00:00Z"));
    await removeMember(A.ctx, m!.id);
    expect(await deliverPendingPush()).toEqual({ sent: 0, failed: 1 });
    expect(sentPushLog).toHaveLength(0);
    const [d] = await db.select().from(D).where(eq(D.channel, "push"));
    expect(d).toMatchObject({ error: "Accès retiré avant l'envoi.", payload: null });
  });
});

describe("nom du restaurant dans l'alerte", () => {
  const bodyOf = async (o: { body?: string; href?: string; establishmentId?: string }) => {
    await db.delete(N);
    await withTenant(A.org.id, () =>
      dispatchNotification(db, A.org.id, [staff.userId], { category: "hygiene", title: "Frigo : 9 °C", ...o }),
    );
    return (await db.select().from(N))[0]!.body;
  };
  it("écrit seulement si la société a plusieurs restaurants et si le texte ne le dit pas", async () => {
    const c = await createCompany(A.ctx, { legalName: "Lieux 360" });
    const one = await createEstablishment(A.ctx, { companyId: c.id, name: "Le Port" });
    const href = `/haccp/temperatures?e=${one.id}`;
    expect(await bodyOf({ body: "Fermer la porte", href })).toBe("Fermer la porte");
    const two = await createEstablishment(A.ctx, { companyId: c.id, name: "La Gare" });
    expect(await bodyOf({ body: "Fermer la porte", href })).toBe("Le Port · Fermer la porte");
    expect(await bodyOf({ body: "Livraison attendue au Port", href })).toBe("Livraison attendue au Port");
    expect(await bodyOf({ href: "/maintenance/pannes/x", establishmentId: two.id })).toBe("La Gare");
    expect(await bodyOf({ body: "La gare : porte ouverte", establishmentId: two.id })).toBe("La gare : porte ouverte");
    // Une liste s'ouvre sur le bon restaurant ; une fiche garde son adresse.
    const hrefOf = async () => (await db.select().from(N))[0]!.href;
    await bodyOf({ href: "/achats/receptions", establishmentId: two.id });
    expect(await hrefOf()).toBe(`/achats/receptions?e=${two.id}`);
    await bodyOf({ href: `/reputation?f=a_repondre&e=${one.id}`, establishmentId: one.id });
    expect(await hrefOf()).toBe(`/reputation?f=a_repondre&e=${one.id}`);
    await bodyOf({ href: `/achats/commandes/${one.id}`, establishmentId: two.id });
    expect(await hrefOf()).toBe(`/achats/commandes/${one.id}`);
    // Restaurant d'une autre société, ou lien illisible : rien d'ajouté.
    expect(await bodyOf({ body: "x", href: "/haccp?e=11111111-2222-4333-8444-555555555555" })).toBe("x");
    expect(await bodyOf({ body: "x", href: "/haccp?e=abc" })).toBe("x");
  });
});

describe("envoi retardé par une panne (tour 26)", () => {
  it("déjà lue entre-temps : le téléphone ne sonne plus, sauf pour la sécurité du compte", async () => {
    await savePushSubscription(staff, web("retard"));
    await alert("Écart lu", "ecart_en_retard");
    await alert("Écart à voir", "ecart_en_retard");
    await dispatchNotification(db, A.org.id, [staff.userId], {
      category: "securite",
      kind: "connexion_nouvel_appareil",
      title: "Nouvel appareil",
    });
    for (const t of ["Écart lu", "Nouvel appareil"]) {
      const [n] = await db.select().from(N).where(eq(N.title, t));
      await markNotificationsRead(staff, [n!.id]);
    }
    expect(await deliverPendingPush()).toEqual({ sent: 2, failed: 0 });
    expect(sentPushLog.map((x) => x.payload.title).sort()).toEqual(["Nouvel appareil", "Écart à voir"].sort());
    const [d] = await db
      .select()
      .from(D)
      .where(and(eq(D.title, "Écart lu"), eq(D.channel, "push")));
    expect(d).toMatchObject({ status: "desactive", payload: null });
  });
});

describe("longue liste (tour 35)", () => {
  it("entière dans la cloche, coupée proprement sur le téléphone", async () => {
    await savePushSubscription(staff, web("longue"));
    const body = Array.from({ length: 40 }, (_, i) => `Frigo ${i + 1} : 15,2 °C`).join(" · ");
    await dispatchNotification(db, A.org.id, [staff.userId], {
      category: "hygiene",
      kind: "temperature_hors_plage",
      title: "40 équipements hors plage",
      body,
    });
    await deliverPendingPush();
    expect((await listNotifications(staff)).items[0]!.body).toBe(body);
    const sent = sentPushLog.at(-1)!.payload.body;
    expect(sent.length).toBeLessThanOrEqual(240);
    expect(sent).toMatch(/15,2 °C …$/);
  });
});

describe("alerte touchée sur le téléphone (tour 28)", () => {
  it("devient lue dans la cloche avec ses répétitions, jamais chez quelqu'un d'autre", async () => {
    await savePushSubscription(staff, web("touche"));
    const relance = (body: string) =>
      dispatchNotification(db, A.org.id, [staff.userId, A.ctx.userId], {
        category: "hygiene",
        kind: "ecart_en_retard",
        title: "Écart ouvert",
        body,
        href: "/haccp/actions-correctives",
      });
    await relance("3 jours");
    await relance("4 jours");
    await alert("Autre alerte", "ecart_ouvert");
    await deliverPendingPush();
    const last = sentPushLog.find((x) => x.payload.body.includes("4 jours"))!;
    expect(last.payload.notice).toMatch(/^[0-9a-f-]{36}$/);
    expect(await markTouchedNotification(A.ctx.userId, last.payload.notice!)).toBe(0);
    expect(await markTouchedNotification(staff.userId, "pas-un-identifiant")).toBe(0);
    expect(await markTouchedNotification(staff.userId, last.payload.notice!)).toBe(2);
    expect(await unreadNotificationCount(staff)).toBe(1);
    expect(await unreadNotificationCount(A.ctx)).toBe(2);
  });
});

describe("envoi sur beaucoup d'appareils", () => {
  it("60 appareils : chacun reçoit une fois, même avec deux passes en même temps", async () => {
    for (let i = 0; i < 60; i++) await savePushSubscription(staff, web(`lot${i}`));
    await alert("Chambre froide hors plage");
    await Promise.all([deliverPendingPush(), deliverPendingPush()]);
    await deliverPendingPush();
    expect(sentPushLog).toHaveLength(60);
    expect(new Set(sentPushLog.map((x) => x.endpoint)).size).toBe(60);
  });
});

describe("navigateur abonné", () => {
  it("passe d'une société à l'autre sans erreur, malgré l'isolation", async () => {
    await withTenant(A.org.id, () => savePushSubscription(A.ctx, web("pc")));
    await withTenant(B.org.id, () => savePushSubscription(B.ctx, web("pc")));
    const rows = await db.select().from(S);
    expect(rows.map((r) => r.organizationId)).toEqual([B.org.id]);
  });
  it("remis à la reconnexion de la même personne, jamais pris à une autre", async () => {
    const id = await savePushSubscription(staff, web("pc"));
    expect(await keepPushDevice(staff, web("pc"), false)).toBe(id);
    expect(await keepPushDevice(A.ctx, web("pc"), true)).toBeNull();
    await removePushSubscription(staff, id);
    expect(await keepPushDevice(staff, web("pc"), false)).toBeNull();
    expect(await keepPushDevice(staff, web("pc"), true)).toBeTruthy();
  });

  it("mot de passe changé : les autres appareils ne reçoivent plus rien, et reviennent à la reconnexion (C13-064)", async () => {
    const ici = await savePushSubscription(staff, web("ici"));
    await savePushSubscription(staff, web("perdu"));
    await savePushSubscription(A.ctx, web("patron"));
    const meta = { ip: null, userAgent: "vitest" };
    const actifs = async (u: string) =>
      (await db.select({ e: S.endpoint }).from(S).where(eq(S.userId, u))).map((x) => x.e.split("/").at(-1));
    await changePassword(
      staff.userId,
      { current: "UnTresBonMotDePasse-42", next: "UnAutreBonMotDePasse-43", keepSessionId: "x", keepPushId: ici },
      meta,
    );
    expect(await actifs(staff.userId)).toEqual(["ici"]);
    expect(await actifs(A.ctx.userId)).toEqual(["patron"]);
    // L'adresse d'envoi est un secret : jamais au journal.
    const j = await db
      .select({ after: schema.auditLog.after, before: schema.auditLog.before })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "notification.device_remove"));
    expect(JSON.stringify(j)).not.toMatch(/fcm|perdu/);
    // Le même appareil, une fois la personne reconnectée dessus ; jamais une autre personne.
    expect(await keepPushDevice(A.ctx, web("perdu"), false)).toBeNull();
    const revenu = await keepPushDevice(staff, web("perdu"), false);
    expect(revenu).toBeTruthy();
    // Retiré ensuite à la main : il ne revient plus tout seul.
    await removePushSubscription(staff, revenu!);
    expect(await keepPushDevice(staff, web("perdu"), false)).toBeNull();
    // Mot de passe oublié, demandé depuis un appareil inconnu : tout s'éteint.
    const lien = await db.transaction((tx) => createResetToken(tx, A.org.id, staff.userId, A.ctx.userId, 3_600_000));
    await completePasswordReset(lien.token, "EncoreUnBonMotDePasse-44", meta);
    expect(await actifs(staff.userId)).toEqual([]);
  });

  it("une personne de deux sociétés : le même téléphone reçoit les alertes des deux (K-901)", async () => {
    await db.delete(S);
    await db.insert(schema.memberships).values({ organizationId: B.org.id, userId: staff.userId, role: "manager" });
    const there = { ...staff, organizationId: B.org.id };
    const orgs = async () =>
      (await db.select({ o: S.organizationId }).from(S).where(eq(S.userId, staff.userId))).map((x) => x.o).sort();
    const both = [A.org.id, B.org.id].sort();
    const id = await withTenant(A.org.id, () => savePushSubscription(staff, web("tel")));
    expect(await orgs()).toEqual(both);
    // Ouvert de nouveau dans l'une ou l'autre : ni doublon, ni déplacement.
    await withTenant(B.org.id, () => savePushSubscription(there, web("tel")));
    expect(await orgs()).toEqual(both);
    expect(await keepPushDevice(staff, web("tel"), false)).toBe(id);

    sentPushLog.length = 0;
    for (const o of both)
      await dispatchNotification(db, o, [staff.userId], {
        category: "absences",
        title: "Demande d'absence",
        body: "Léa",
        href: "/absences",
      });
    expect(await deliverPendingPush()).toEqual({ sent: 2, failed: 0 });
    const got = sentPushLog.map((x) => x.payload as { body: string; href: string; tag: string });
    // Chaque alerte dit sa société, ouvre la bonne, et l'une ne remplace pas l'autre à l'écran.
    for (const o of [A.org, B.org])
      expect(got).toContainEqual(
        expect.objectContaining({
          body: `${o.name} · Léa`,
          href: `/api/notifications/ouvrir?societe=${o.id}&vers=%2Fabsences`,
        }),
      );
    expect(new Set(got.map((x) => x.tag)).size).toBe(2);

    // Une autre personne prend le téléphone : plus rien de la première, dans aucune société.
    await withTenant(A.org.id, () => savePushSubscription(A.ctx, web("tel")));
    expect(await orgs()).toEqual([]);
    // « Retirer » coupe le téléphone partout, et une simple visite ne le remet pas.
    const again = await savePushSubscription(staff, web("tel"));
    await expect(removePushSubscription({ ...A.ctx }, again)).rejects.toThrow("introuvable");
    await withTenant(A.org.id, () => removePushSubscription(staff, again));
    expect(await orgs()).toEqual([]);
    expect(await keepPushDevice(there, web("tel"), false)).toBeNull();
    await db
      .delete(schema.memberships)
      .where(and(eq(schema.memberships.organizationId, B.org.id), eq(schema.memberships.userId, staff.userId)));
  });
});

describe("lecture, pages et suppression", () => {
  const fill = (n: number, c: AccessContext = staff) =>
    db.insert(N).values(
      Array.from({ length: n }, (_, i) => ({
        organizationId: c.organizationId,
        userId: c.userId,
        kind: "planning",
        title: `Note ${i}`,
        createdAt: new Date(Date.now() - i * 60_000),
      })),
    );
  it("afficher une page ne marque lues que ses lignes, les anciennes restent accessibles", async () => {
    await fill(64);
    const p1 = await listNotifications(staff);
    expect([p1.items.length, p1.total, p1.unread, p1.pages]).toEqual([30, 64, 64, 3]);
    await markNotificationsRead(
      staff,
      p1.items.map((n) => n.id),
    );
    expect(await unreadNotificationCount(staff)).toBe(34);
    expect((await listNotifications(staff, { filter: "non_lues" })).items[0]!.title).toBe("Note 30");
    const p3 = await listNotifications(staff, { page: 99 });
    expect([p3.page, p3.items.length]).toEqual([3, 4]);
    await markNotificationsRead(staff, []);
    expect(await unreadNotificationCount(staff)).toBe(34);
    await markNotificationsRead(staff);
    expect(await unreadNotificationCount(staff)).toBe(0);
  });
  it("28 connexions identiques ne prennent qu'une ligne de la page (CA16-01)", async () => {
    await fill(40);
    const noon = new Date(`${new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)}T11:00:00Z`).getTime();
    const same = (i: number, body: string) => ({
      organizationId: staff.organizationId,
      userId: staff.userId,
      kind: "connexion",
      title: "Nouvelle connexion",
      body,
      createdAt: new Date(noon - i * 60_000),
    });
    await db
      .insert(N)
      .values(Array.from({ length: 128 }, (_, i) => same(i, `Connexion à 12:${10 + (i % 40)} depuis Paris`)));
    await db.insert(N).values(same(500, "Connexion à 12:00 depuis Lyon"));
    const p1 = await listNotifications(staff);
    expect([groupNotifications(p1.items).length, p1.total, p1.pages]).toEqual([30, 169, 2]);
    const p2 = await listNotifications(staff, { page: 2 });
    const lines = groupNotifications(p2.items);
    expect(lines.map((g) => g.count)).toEqual([...Array(10).fill(1), 128, 1]);
    // Toute la ligne se supprime d'un coup, même au-delà de cent répétitions.
    expect(await deleteNotifications(staff, lines[10]!.ids)).toBe(128);
    const unread = await listNotifications(staff, { filter: "non_lues", perPage: 100 });
    expect([unread.items.length, unread.pages]).toEqual([41, 1]);
  });
  it("effacer les alertes de l'appareil : seulement si plus rien n'est à lire, dans aucune société", async () => {
    expect(await nothingToRead(staff.userId)).toBe(true);
    await alert("Frigo 1");
    expect(await nothingToRead(staff.userId)).toBe(false);
    await db.update(N).set({ readAt: new Date() });
    expect(await nothingToRead(staff.userId)).toBe(true);
    // Une autre société de la même personne a une alerte non lue : ses appareils sont les mêmes.
    const [m] = await db
      .insert(schema.memberships)
      .values({ organizationId: B.org.id, userId: staff.userId, role: "staff" })
      .returning({ id: schema.memberships.id });
    const other = { organizationId: B.org.id, userId: staff.userId, kind: "planning", title: "Autre société" };
    await db.insert(N).values(other);
    expect(await withTenant(A.org.id, () => nothingToRead(staff.userId))).toBe(false);
    await db.delete(schema.memberships).where(eq(schema.memberships.id, m!.id));
    expect(await nothingToRead(staff.userId)).toBe(true);
    // Cloche coupée pour un sujet : l'alerte n'existe que sur le téléphone, on n'y touche pas.
    await setPreference(staff, { category: "planning", channel: "in_app", enabled: false });
    expect(await nothingToRead(staff.userId)).toBe(false);
  });

  it("alertes de l'appareil : lues, réglées ou supprimées s'effacent, les autres restent (C16-258)", async () => {
    const base = { organizationId: A.org.id, kind: "temperature_hors_plage", href: "/haccp" };
    const add = async (title: string, userId: string, readAt: Date | null) =>
      (
        await db
          .insert(N)
          .values({ ...base, title, body: "8 °C", userId, readAt })
          .returning()
      )[0]!;
    const now = new Date();
    const read = await add("Frigo lu", staff.userId, now);
    const left = await add("Frigo à lire", staff.userId, null);
    const other = await add("Frigo d'un collègue", A.ctx.userId, now);
    const gone = crypto.randomUUID();
    expect((await doneOnDevice(staff.userId, [read.id, left.id, other.id, gone, "n'importe quoi"])).sort()).toEqual(
      [read.id, gone].sort(),
    );
    // Android : l'étiquette, telle qu'elle est partie, avec ou sans la société.
    const tag = (n: typeof read, href = n.href!) => pushTag("hygiene", n.title, href, n.body, n.kind);
    const many = tag(read, `${A.org.id}${read.href}`);
    const unknown = "hygiene-0123456789abcdef";
    expect(await doneOnDevice(staff.userId, [tag(read), many, tag(left), tag(other), unknown])).toEqual([
      tag(read),
      many,
    ]);
    // La même alerte revenue depuis : rien ne s'efface.
    await add("Frigo lu", staff.userId, null);
    expect(await doneOnDevice(staff.userId, [tag(read)])).toEqual([]);
  });

  it("supprimer une ligne : jamais celle d'une autre personne, identifiant invalide ignoré", async () => {
    await fill(1);
    await fill(1, A.ctx);
    const [mine] = (await listNotifications(staff)).items;
    expect(await deleteNotifications(A.ctx, [mine!.id])).toBe(0);
    expect(await deleteNotifications(staff, ["pas-un-id"])).toBe(0);
    expect(await deleteNotifications(staff, [mine!.id])).toBe(1);
    expect((await listNotifications(A.ctx)).total).toBe(1);
  });
  it("purge : plus d'un an seulement", async () => {
    await fill(2);
    await db
      .update(N)
      .set({ createdAt: new Date(Date.now() - 366 * 86_400_000) })
      .where(and(eq(N.userId, staff.userId), eq(N.title, "Note 1")));
    expect(await purgeOldNotifications()).toBe(1);
    expect((await listNotifications(staff)).total).toBe(1);
  });
});

describe("envoi qui échoue : la personne sait quoi faire (tour 15)", () => {
  const mail = async (o: { status: string; to: string; lastError?: string; title: string; at: string }) => {
    const [m] = await db
      .insert(schema.emailOutbox)
      .values({
        organizationId: A.org.id,
        kind: "annonce",
        toEmail: o.to,
        subject: o.title,
        text: "x",
        status: o.status,
        lastError: o.lastError ?? null,
      })
      .returning({ id: schema.emailOutbox.id });
    await db.insert(D).values({
      organizationId: A.org.id,
      userId: staff.userId,
      category: "hygiene",
      channel: "email",
      status: "en_attente",
      title: o.title,
      emailOutboxId: m!.id,
      createdAt: new Date(o.at),
    });
  };
  const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const failure = async () => (await getPreferences(staff)).mailFailure;

  it("un appareil qui ne répond plus est nommé dans les réglages, jusqu'à sa réactivation", async () => {
    await savePushSubscription(staff, web("mort"));
    const spy = vi.spyOn(push, "sendPush").mockResolvedValue({ ok: false, gone: true, error: "Appareil désinscrit." });
    await alert("Frigo trop chaud");
    expect(await deliverPendingPush()).toEqual({ sent: 0, failed: 1 });
    spy.mockRestore();
    const p = await getPreferences(staff);
    expect(p.devices).toEqual([]);
    expect(p.lostDevices.map((d) => d.label)).toEqual(["Chrome sur Windows"]);
    // Jamais montré à quelqu'un d'autre.
    expect((await getPreferences(A.ctx)).lostDevices).toEqual([]);
    await savePushSubscription(staff, web("neuf"));
    expect((await getPreferences(staff)).lostDevices).toEqual([]);
  });
  it("un appareil retiré par la personne n'est pas signalé", async () => {
    const id = await savePushSubscription(staff, web("retire"));
    await removePushSubscription(staff, id);
    expect((await getPreferences(staff)).lostDevices).toEqual([]);
  });
  it("beaucoup de refus sur un appareil ne cachent pas ceux d'un autre", async () => {
    const a = await savePushSubscription(staff, web("a"));
    const b = await savePushSubscription(staff, web("b"));
    const row = (sub: string, h: number) => ({
      organizationId: A.org.id,
      userId: staff.userId,
      category: "hygiene",
      channel: "push",
      status: "echec",
      title: "t",
      pushSubscriptionId: sub,
      error: "Service de notification : erreur 500",
      createdAt: new Date(ago(h)),
    });
    await db.insert(D).values([row(b, 9), ...Array.from({ length: 60 }, () => row(a, 1))]);
    const issues = (await getPreferences(staff)).devices.map((d) => d.issue);
    expect(issues).toHaveLength(2);
    expect(issues.every((i) => i?.includes("erreur 500"))).toBe(true);
  });
  it("adresse refusée : montrée avec l'adresse, plus rien une fois corrigée ou après un envoi réussi", async () => {
    const lastError = "Adresse du destinataire refusée par Gmail.";
    await mail({ status: "echec", to: "sam.360@test.local", lastError, title: "Refusé", at: ago(5) });
    expect(await failure()).toMatchObject({ title: "Refusé", address: "sam.360@test.local" });
    await mail({ status: "envoye", to: "sam.360@test.local", title: "Reçu", at: ago(4) });
    expect(await failure()).toBeNull();
    await mail({ status: "echec", to: "ancienne@test.local", lastError, title: "Ancienne", at: ago(3) });
    expect(await failure()).toBeNull();
  });
  it("autre cause que l'adresse : dite sans accuser l'adresse", async () => {
    await mail({
      status: "echec",
      to: "sam.360@test.local",
      lastError: "Impossible de joindre",
      title: "P",
      at: ago(1),
    });
    expect(await failure()).toMatchObject({ title: "P", address: null });
  });
  it("adresse mal écrite, jamais mise en file : montrée aussi", async () => {
    await db.update(schema.users).set({ email: "sam.360@test" }).where(eq(schema.users.id, staff.userId));
    await db.insert(D).values({
      organizationId: A.org.id,
      userId: staff.userId,
      category: "hygiene",
      channel: "email",
      status: "echec",
      title: "Mal écrite",
      error: "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).",
    });
    expect(await failure()).toMatchObject({ title: "Mal écrite", address: "sam.360@test" });
    await db.update(schema.users).set({ email: "sam.360@test.local" }).where(eq(schema.users.id, staff.userId));
    expect(await failure()).toBeNull();
  });
});

describe("abonnement du navigateur qui change ou s'éteint tout seul (tour 16)", () => {
  const dead = { ok: false as const, gone: true, error: "Appareil désinscrit." };
  const endpoints = async () => (await db.select({ e: S.endpoint }).from(S)).map((x) => x.e);

  it("éteint chez Google : un abonnement neuf est demandé, à la bonne personne seulement", async () => {
    const id = await savePushSubscription(staff, web("mort"));
    expect(await pushNeedsRenewal(staff, id, web("mort").endpoint)).toBe(false);
    const spy = vi.spyOn(push, "sendPush").mockResolvedValue(dead);
    await alert("Frigo");
    await deliverPendingPush();
    spy.mockRestore();
    expect(await pushNeedsRenewal(staff, id, web("mort").endpoint)).toBe(true);
    expect(await pushNeedsRenewal(staff, id, null)).toBe(true);
    // Ordinateur partagé : jamais pour un autre compte, ni pour un témoin illisible.
    expect(await pushNeedsRenewal(A.ctx, id, null)).toBe(false);
    expect(await pushNeedsRenewal(staff, "n'importe quoi", null)).toBe(false);
    expect(await pushNeedsRenewal(staff, null, null)).toBe(false);
  });
  it("changé par le navigateur : le neuf remplace l'ancien, sans doublon", async () => {
    const id = await savePushSubscription(staff, web("ancien"));
    expect(await pushNeedsRenewal(staff, id, web("neuf").endpoint)).toBe(true);
    const next = await replacePushSubscription(staff, web("neuf"), id);
    expect(next).not.toBe(id);
    expect(await endpoints()).toEqual([web("neuf").endpoint]);
    // Même appareil réenregistré : rien n'est retiré.
    expect(await replacePushSubscription(staff, web("neuf"), next)).toBe(next);
    expect(await endpoints()).toEqual([web("neuf").endpoint]);
  });
  it("retiré par la personne : ne revient jamais tout seul", async () => {
    const id = await savePushSubscription(staff, web("retire"));
    await removePushSubscription(staff, id);
    expect(await pushNeedsRenewal(staff, id, web("retire").endpoint)).toBe(false);
  });
  it("application réinstallée : l'ancien jeton qui s'éteint après n'est pas annoncé comme une panne", async () => {
    await savePushSubscription(staff, web("avant"));
    await savePushSubscription(staff, web("apres"));
    const spy = vi
      .spyOn(push, "sendPush")
      .mockImplementation(async (d) => (d.endpoint === web("avant").endpoint ? dead : { ok: true }));
    await alert("Frigo");
    expect(await deliverPendingPush()).toEqual({ sent: 1, failed: 1 });
    spy.mockRestore();
    expect((await getPreferences(staff)).lostDevices).toEqual([]);
  });
});

describe("bouton « M'envoyer un essai » (tour 16)", () => {
  it("dit quel appareil a accepté et lequel a refusé, sans sonner deux fois", async () => {
    await savePushSubscription(staff, { ...web("bon"), label: "Chrome sur Mac" });
    await savePushSubscription(staff, { ...web("casse"), label: "Firefox sur Windows" });
    const spy = vi
      .spyOn(push, "sendPush")
      .mockImplementation(async (d) =>
        d.endpoint === web("bon").endpoint ? { ok: true } : { ok: false, gone: false, error: "Service coupé" },
      );
    const r = await sendTestNotification(staff);
    expect(r.inApp).toBe(1);
    expect(r.devices.sort((a, b) => a.label.localeCompare(b.label))).toEqual([
      { label: "Chrome sur Mac", ok: true, error: null },
      { label: "Firefox sur Windows", ok: false, error: "Service coupé" },
    ]);
    // La file ne renvoie pas l'essai déjà parti.
    expect(await deliverPendingPush()).toEqual({ sent: 0, failed: 0 });
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
  it("aucun appareil : la cloche seule, sans erreur", async () => {
    expect(await sendTestNotification(staff)).toMatchObject({ inApp: 1, push: 0, devices: [] });
  });
});

describe("personne qui a quitté le restaurant (tour 17)", () => {
  it("n'est plus prévenue de la suite de ce qu'elle y avait saisi", async () => {
    const co = await createCompany(A.ctx, { legalName: "Deux adresses SAS" });
    const mk = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
    const [here, left] = [await mk("Ici"), await mk("Quitté")];
    const M = schema.memberships;
    const [m] = await db
      .update(M)
      .set({ allEstablishments: false })
      .where(and(eq(M.organizationId, A.org.id), eq(M.userId, staff.userId)))
      .returning({ id: M.id });
    await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: here });
    const send = (est: string, who: string) =>
      dispatchNotification(db, A.org.id, [who], {
        category: "maintenance",
        kind: "panne_reparee",
        title: `Panne réparée ${est}`,
        establishmentId: est,
        stillAt: est,
      });
    expect((await send(here, staff.userId)).inApp).toBe(1);
    expect((await send(left, staff.userId)).inApp).toBe(0);
    expect((await send(left, A.userId)).inApp).toBe(1);
    await db.update(M).set({ allEstablishments: true }).where(eq(M.id, m!.id));
  });
});

describe("pendant un congé (tour 20)", () => {
  const send = (kind = "haccp_en_retard", category = "hygiene") =>
    dispatchNotification(db, A.org.id, [staff.userId, A.ctx.userId], {
      category,
      kind,
      title: "À faire",
      href: "/haccp",
    });
  const pushed = async () =>
    (
      await db
        .select()
        .from(D)
        .where(and(eq(D.channel, "push"), ne(D.status, "desactive")))
    )
      .map((d) => d.userId)
      .sort();
  const both = () => [staff.userId, A.ctx.userId].sort();
  const absence = (part: "journee" | "matin", kind: "conge_paye" | "repos_hebdo" = "conge_paye") =>
    db.insert(schema.planningAbsences).values({
      organizationId: A.org.id,
      employeeId: emp,
      date: new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(new Date()),
      kind,
      part,
      createdBy: A.ctx.userId,
    });
  let emp: string;
  beforeAll(async () => {
    const [place] = await db
      .select()
      .from(schema.establishments)
      .where(eq(schema.establishments.organizationId, A.org.id));
    const [e] = await db
      .insert(schema.employees)
      .values({
        organizationId: A.org.id,
        establishmentId: place!.id,
        team: "Salle",
        registryNumber: 9001,
        firstName: "Sam",
        birthName: "Serveur",
        lastName: "Serveur",
        userId: staff.userId,
      })
      .returning();
    emp = e!.id;
  });
  beforeEach(async () => {
    await db.delete(schema.planningAbsences);
    await savePushSubscription(staff, web("conge-sam"));
    await savePushSubscription(A.ctx, web("conge-chef"));
  });

  it("congé : la cloche seule, un collègue présent est prévenu", async () => {
    await absence("journee");
    await send();
    expect(await pushed()).toEqual([A.ctx.userId]);
    expect(await db.select().from(N).where(eq(N.userId, staff.userId))).toHaveLength(1);
  });
  it("demande d'un salarié, commande à valider : un responsable présent suffit (tour 25)", async () => {
    await absence("journee");
    for (const [kind, category] of [
      ["absence_demande", "absences"],
      ["transport_depose", "documents_rh"],
      ["commande_a_valider", "commandes"],
      ["oubli_pointage", "planning"],
    ] as const) {
      await db.delete(D);
      await send(kind, category);
      expect([kind, await pushed()]).toEqual([kind, [A.ctx.userId]]);
    }
  });
  it("urgence, sujet personnel, demi-journée ou repos de la semaine : comme d'habitude", async () => {
    await absence("journee");
    await send("temperature_hors_plage");
    expect(await pushed()).toEqual(both());
    await db.delete(D);
    await send("planning", "planning");
    expect(await pushed()).toEqual(both());
    for (const [part, kind] of [
      ["matin", "conge_paye"],
      ["journee", "repos_hebdo"],
    ] as const) {
      await db.delete(D);
      await db.delete(N);
      await db.delete(schema.planningAbsences);
      await absence(part, kind);
      await send();
      expect(await pushed()).toEqual(both());
    }
  });
  it("personne d'autre n'est joignable : la personne en congé est prévenue", async () => {
    await absence("journee");
    await db.delete(S).where(eq(S.userId, A.ctx.userId));
    await send();
    expect(await pushed()).toEqual([staff.userId]);
  });
  it("le seul collègue présent a une adresse refusée : la personne en congé est prévenue (tour 59)", async () => {
    await absence("journee");
    await db.delete(S).where(eq(S.userId, A.ctx.userId));
    await db.insert(schema.integrationConnections).values({
      organizationId: A.org.id,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "resto.test@example.com", senderName: "Test", appUrl: "https://altair.example" },
    });
    const [chef] = await db.select().from(schema.users).where(eq(schema.users.id, A.ctx.userId));
    await setPreference(A.ctx, { category: "hygiene", channel: "email", enabled: true });
    await send();
    expect(await pushed()).toEqual([]); // le collègue est prévenu par e-mail
    await db.delete(D);
    await db.delete(N);
    await db.insert(schema.emailOutbox).values({
      organizationId: A.org.id,
      kind: "test",
      toEmail: chef!.email,
      subject: "Essai",
      text: "Essai",
      status: "echec",
      lastError: "Adresse du destinataire refusée par Gmail.",
    });
    await send();
    expect(await pushed()).toEqual([staff.userId]);
    await db.delete(schema.emailOutbox);
    await db.delete(schema.integrationConnections);
  });
  it("réglage coupé : tout arrive ; il n'existe que pour une personne qui a une fiche salarié", async () => {
    await absence("journee");
    await setPreference(staff, { category: "conges", channel: "push", enabled: false });
    await send();
    expect(await pushed()).toEqual(both());
    expect((await getPreferences(staff)).quietLeave).toBe(false);
    expect((await getPreferences(A.ctx)).quietLeave).toBeNull();
  });
});

it("motif d'une absence : dans la cloche, jamais sur l'écran verrouillé (C16-154)", async () => {
  await savePushSubscription(A.ctx, web("verrou"));
  const what = "Arrêt maladie du 28/12/2026 au 30/12/2026";
  await dispatchNotification(db, A.org.id, [A.ctx.userId], {
    category: "absences",
    kind: "absence_demande",
    title: "Demande d'absence : Sam Serveur",
    body: what,
    href: "/equipe/demandes",
    email: false,
  });
  await deliverPendingPush();
  const seen = sentPushLog.filter((x) => x.payload.title === "Demande d'absence : Sam Serveur");
  expect(seen.length).toBeGreaterThan(0);
  for (const x of seen) {
    expect(JSON.stringify(x.payload)).not.toContain("maladie");
    expect(x.payload.body).toContain("Absence du 28/12/2026 au 30/12/2026");
  }
  const [n] = await db.select().from(N).where(eq(N.kind, "absence_demande"));
  expect(n!.body).toContain(what);
});

describe("e-mails de la nuit (tour 18)", () => {
  const O = schema.emailOutbox;
  const mails = async () => (await db.select().from(O).where(eq(O.toEmail, "sam.360@test.local"))).map((m) => m);
  const at = (iso: string) => {
    process.env.ALTAIR_PUSH_NIGHT = "on";
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(iso) });
  };
  beforeAll(async () => {
    await db.insert(schema.integrationConnections).values({
      organizationId: A.org.id,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "resto.test@example.com", senderName: "Test", appUrl: "https://altair.example" },
    });
  });
  beforeEach(async () => {
    await db.delete(O);
  });

  it("à 2 h : une relance attend 7 h, une urgence part tout de suite", async () => {
    at("2026-12-23T01:10:00Z");
    await alert("Écart ouvert", "ecart_en_retard");
    await alert("Chambre froide hors plage");
    await deliverOutbox(A.org.id);
    expect((await mails()).map((m) => [m.subject.includes("Écart"), m.status]).sort()).toEqual([
      [false, "envoye"],
      [true, "en_attente"],
    ]);
    vi.setSystemTime(new Date("2026-12-23T06:01:00Z"));
    expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 1 });
    expect((await mails()).every((m) => m.status === "envoye")).toBe(true);
  });
  it("e-mail du soir en échec : son nouvel essai ne sonne pas à 1 h (tour 34)", async () => {
    at("2026-12-22T21:50:00Z");
    await alert("Écart du soir", "acces_conserve");
    await alert("Chambre froide hors plage");
    await db.update(O).set({ attempts: 2, nextAttemptAt: new Date("2026-12-22T23:55:00Z") });
    vi.setSystemTime(new Date("2026-12-23T00:00:00Z"));
    await deliverOutbox(A.org.id);
    expect((await mails()).map((m) => [m.subject.includes("Écart"), m.status, m.attempts]).sort()).toEqual([
      [false, "envoye", expect.any(Number)],
      [true, "en_attente", 0],
    ]);
    vi.setSystemTime(new Date("2026-12-23T06:01:00Z"));
    expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 1 });
  });
  it("le lien de l'e-mail vers la page de l'alerte la marque comme lue, les autres liens non (tour 29)", async () => {
    await dispatchNotification(db, A.org.id, [staff.userId], {
      category: "hygiene",
      kind: "ecart_en_retard",
      title: "Écart à traiter",
      href: "/haccp/actions-correctives",
      email: ({ link, cfg }) => ({ subject: "Écart", text: `${link}\n${cfg.appUrl}/haccp/suivi` }),
    });
    const [m] = await mails();
    const [n] = await db.select().from(N).where(eq(N.title, "Écart à traiter"));
    expect(m!.text).toMatch(new RegExp(`/haccp/actions-correctives[^\\s]*[?&]avis=${n!.id}`));
    expect(m!.text.match(/avis=/g)).toHaveLength(1);
    expect(await markTouchedNotification(staff.userId, n!.id)).toBe(1);
  });
  it("accès retiré alors qu'un e-mail de la journée attend un nouvel essai : il ne part plus, la sécurité du compte si (C18-058)", async () => {
    at("2026-12-23T10:00:00Z");
    await alert("Chambre froide hors plage");
    await dispatchNotification(db, A.org.id, [staff.userId], { category: "securite", title: "Mot de passe changé" });
    await db.update(O).set({ attempts: 1, nextAttemptAt: new Date("2026-12-23T10:30:00Z") });
    const M = schema.memberships;
    const mine = and(eq(M.userId, staff.userId), eq(M.organizationId, A.org.id));
    const [m] = await db.select().from(M).where(mine);
    await db.delete(M).where(mine);
    try {
      vi.setSystemTime(new Date("2026-12-23T10:31:00Z"));
      expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 1 });
      expect((await mails()).map((x) => [x.subject.includes("Mot de passe"), x.status])).toEqual([[true, "envoye"]]);
      const [d] = await db
        .select()
        .from(D)
        .where(and(eq(D.title, "Chambre froide hors plage"), eq(D.channel, "email")));
      expect(d).toMatchObject({ status: "desactive", error: "Accès retiré avant l'envoi." });
    } finally {
      await db.insert(M).values(m!);
    }
  });
  it("lue dans ALTAIR pendant une panne d'envoi : l'e-mail ne part plus, sauf s'il porte un contenu à lui (C16-179)", async () => {
    at("2026-12-23T10:00:00Z");
    for (const x of ["Lue", "Restée"]) await alert(x);
    await dispatchNotification(db, A.org.id, [staff.userId], {
      category: "planning",
      title: "Planning lu",
      email: () => ({ subject: "Planning complet", text: "Lundi 9 h à 17 h" }),
    });
    await db.update(O).set({
      attempts: 1,
      createdAt: new Date("2026-12-23T10:00:00Z"),
      nextAttemptAt: new Date("2026-12-23T14:00:00Z"),
    });
    const read = await db
      .select({ id: N.id })
      .from(N)
      .where(inArray(N.title, ["Lue", "Planning lu"]));
    await markNotificationsRead(
      staff,
      read.map((x) => x.id),
    );
    vi.setSystemTime(new Date("2026-12-23T14:01:00Z"));
    expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 2, failed: 0 });
    const subjects = (await mails()).map((m) => m.subject).join();
    expect(subjects).toContain("Restée");
    expect(subjects).toContain("Planning complet");
    const [d] = await db
      .select()
      .from(D)
      .where(and(eq(D.title, "Lue"), eq(D.channel, "email")));
    expect(d).toMatchObject({ status: "desactive", error: "Lue ou réglée avant l'envoi." });
  });
  it("au matin : ni ce qui est lu, ni ce qui est supprimé", async () => {
    at("2026-12-23T01:10:00Z");
    for (const x of ["Lue", "Supprimée", "Restée"]) await alert(x, "acces_conserve");
    const id = async (x: string) => (await db.select().from(N).where(eq(N.title, x)))[0]!.id;
    await markNotificationsRead(staff, [await id("Lue")]);
    await deleteNotifications(staff, [await id("Supprimée")]);
    vi.setSystemTime(new Date("2026-12-23T06:01:00Z"));
    expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 1, failed: 0 });
    expect((await mails()).map((m) => m.subject).join()).toContain("Restée");
    expect(await mails()).toHaveLength(1);
  });
  it("plus de trois dans la nuit : un seul e-mail, qui les cite tous (tour 19)", async () => {
    at("2026-12-23T01:10:00Z");
    const all = ["Un", "Deux", "Trois", "Quatre", "Cinq"];
    for (const x of all) await alert(x, "acces_conserve");
    const id = (await db.select().from(N).where(eq(N.title, "Cinq")))[0]!.id;
    await markNotificationsRead(staff, [id]);
    vi.setSystemTime(new Date("2026-12-23T06:01:00Z"));
    expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 1, failed: 0 });
    const [m, ...rest] = await mails();
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ subject: "4 notifications de la nuit", kind: "resume_nuit", status: "envoye" });
    for (const x of all.slice(0, 4)) expect(m!.text).toContain(`• ${x}`);
    expect(m!.text).not.toContain("Cinq");
    // Chaque alerte de l'historique suit l'e-mail qui l'a portée.
    const lines = await db.select().from(D).where(eq(D.emailOutboxId, m!.id));
    expect(lines.map((d) => d.title).sort()).toEqual(all.slice(0, 4).sort());
    expect(lines.every((d) => !d.payload?.night)).toBe(true);
    expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 0 });
  });
  it("trois ou moins : chaque e-mail part tel quel", async () => {
    at("2026-12-23T01:10:00Z");
    for (const x of ["Un", "Deux", "Trois"]) await alert(x, "acces_conserve");
    vi.setSystemTime(new Date("2026-12-23T06:01:00Z"));
    expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 3 });
  });
  it("e-mail au texte écrit exprès : jamais fondu dans le résumé", async () => {
    at("2026-12-23T01:10:00Z");
    for (const x of ["Un", "Deux", "Trois", "Quatre"]) await alert(x, "acces_conserve");
    await db.execute(
      sql`update notification_deliveries set payload = payload || '{"own":true}' where channel = 'email' and title = 'Un' and email_outbox_id is not null`,
    );
    vi.setSystemTime(new Date("2026-12-23T06:01:00Z"));
    expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 4 });
  });
  it("cloche coupée : l'e-mail gardé part quand même au matin", async () => {
    await setPreference(staff, { category: "hygiene", channel: "in_app", enabled: false });
    at("2026-12-23T01:10:00Z");
    await alert("Écart ouvert", "ecart_en_retard");
    vi.setSystemTime(new Date("2026-12-23T06:01:00Z"));
    expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 1 });
  });
  it("cloche coupée : réglée dans la nuit, ni e-mail ni téléphone au matin, et pas de doublon (C16-123)", async () => {
    await savePushSubscription(staff, web("sanscloche"));
    await setPreference(staff, { category: "hygiene", channel: "in_app", enabled: false });
    at("2026-12-23T01:10:00Z");
    const ask = (body: string) =>
      dispatchNotification(db, A.org.id, [staff.userId], {
        category: "hygiene",
        kind: "essai_demande",
        title: "Demande",
        body,
        href: "/haccp/actions-correctives",
      });
    expect(await ask("Four")).toMatchObject({ inApp: 0, email: 1, push: 1 });
    expect(await ask("Four")).toMatchObject({ email: 0, push: 0 });
    expect(await ask("Frigo")).toMatchObject({ email: 1, push: 1 });
    await settleNotifications(db, A.org.id, { kinds: ["essai_demande"], title: "Demande", body: "Four" });
    // Même demande renvoyée après réponse : annoncée de nouveau, puis réglée.
    expect(await ask("Four")).toMatchObject({ email: 1, push: 1 });
    await settleNotifications(db, A.org.id, { kinds: ["essai_demande"], title: "Demande", body: "Four" });
    // Écart refermé par un collègue : la passe du planificateur l'arrête aussi.
    await alert("Écart fermé", "ecart_en_retard");
    await settleSolvedAlerts();
    vi.setSystemTime(new Date("2026-12-23T06:01:00Z"));
    expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 1 });
    expect((await mails()).map((m) => m.text).join()).toContain("Frigo");
    expect(await deliverPendingPush()).toEqual({ sent: 1, failed: 0 });
    expect(sentPushLog.map((x) => x.payload.body)).toEqual(["Frigo"]);
  });
  it("sujet coupé pendant qu'un envoi attend : il ne part plus (C16-124)", async () => {
    await savePushSubscription(staff, web("coupe"));
    at("2026-12-23T01:10:00Z");
    await alert("Écart gardé", "acces_conserve");
    await setPreference(staff, { category: "hygiene", channel: "push", enabled: false });
    vi.setSystemTime(new Date("2026-12-23T06:01:00Z"));
    expect(await deliverPendingPush()).toEqual({ sent: 0, failed: 0 });
    expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 1 });
    vi.setSystemTime(new Date("2026-12-24T01:10:00Z"));
    await alert("Écart gardé 2", "acces_conserve");
    await setPreference(staff, { category: "hygiene", channel: "email", enabled: false });
    vi.setSystemTime(new Date("2026-12-24T06:01:00Z"));
    expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 0 });
  });
  it("droit ou restaurant retiré dans la nuit : ni e-mail, ni téléphone, ni titre dans le résumé (C13-156)", async () => {
    const M = schema.memberships,
      mien = and(eq(M.organizationId, A.org.id), eq(M.userId, staff.userId));
    const c = await createCompany(A.ctx, { legalName: "Nuit 156" });
    const est = await createEstablishment(A.ctx, { companyId: c.id, name: "Le Quai" });
    const quatre = async (href: string) => {
      await db.delete(O);
      await db.delete(D);
      await db.delete(N);
      sentPushLog.length = 0;
      at("2026-12-23T01:10:00Z");
      for (const title of ["Un", "Deux", "Trois", "Quatre"])
        await dispatchNotification(db, A.org.id, [staff.userId], {
          category: "hygiene",
          kind: "acces_conserve",
          title,
          href,
        });
      await dispatchNotification(db, A.org.id, [staff.userId], { category: "planning", title: "Planning publié" });
    };
    const matin = async () => {
      vi.setSystemTime(new Date("2026-12-23T06:01:00Z"));
      await deliverOutbox(A.org.id);
      await deliverPendingPush();
      expect(sentPushLog.map((x) => x.payload.title)).toEqual(["Planning publié"]);
      expect((await mails()).map((m) => m.subject)).toEqual([expect.stringContaining("Planning")]);
      expect((await mails()).map((m) => m.text).join()).not.toContain("Quatre");
    };
    await savePushSubscription(staff, web("reduit"));
    try {
      await quatre("/haccp");
      await db
        .update(M)
        .set({ permissionsRemoved: ["haccp.record", "haccp.manage"] })
        .where(mien);
      await matin();
      await db.update(M).set({ permissionsRemoved: [] }).where(mien);
      await quatre(`/haccp?e=${est.id}`);
      await db.update(M).set({ allEstablishments: false }).where(mien);
      await matin();
    } finally {
      await db.update(M).set({ allEstablishments: true, permissionsRemoved: [] }).where(mien);
    }
  });
  it("silence de nuit arrêté par la personne : l'e-mail n'attend pas le matin", async () => {
    await setPreference(staff, { category: "nuit", channel: "push", enabled: false });
    at("2026-12-23T01:10:00Z");
    await alert("Écart ouvert", "ecart_en_retard");
    // Société de plus de deux restaurants : dix minutes pour réunir le même rappel (C16-353), puis il part en pleine nuit.
    expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 0 });
    at("2026-12-23T01:21:00Z");
    expect(await deliverOutbox(A.org.id)).toMatchObject({ sent: 1 });
  });
});
