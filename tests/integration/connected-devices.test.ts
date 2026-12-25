import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createSession, getSession, hashToken } from "@/lib/services/core/auth";
import { linkSessionDevice, noteLoginDevice } from "@/lib/services/account/login-devices";
import { startAssistance } from "@/lib/services/platform/platform-admin";
import { disconnectDevices, forgetDevice, listDevices } from "@/lib/services/account/connected-devices";
import { activityLabel } from "@/lib/platform/device-activity";
import { makeTenant, resetTestDatabase } from "./helpers";

// Page « Appareils connectés » (v0.796 pour l'administrateur ALTAIR, tous les comptes depuis l'audit 360°). Données fictives.
const PC = { ip: "203.0.113.10", userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36" };
const PHONE = { ip: "198.51.100.7", userAgent: "Mozilla/5.0 (iPhone) Version/18.0 Mobile/15E148 Safari/604.1" };
let admin: Awaited<ReturnType<typeof makeTenant>>;
let client: Awaited<ReturnType<typeof makeTenant>>;

async function connect(userId: string, meta: typeof PC) {
  const s = await createSession(userId, meta);
  const d = await noteLoginDevice(userId, null, meta);
  await linkSessionDevice(s.token, d.deviceId);
  return { token: s.token, id: hashToken(s.token), deviceId: d.deviceId };
}
const alive = async (token: string) => !!(await getSession(token));

beforeAll(async () => {
  await resetTestDatabase();
  admin = await makeTenant("ALTAIR");
  client = await makeTenant("Client");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, admin.userId));
});
beforeEach(async () => {
  await db.delete(schema.sessions);
  await db.delete(schema.knownDevices);
});
afterAll(async () => {
  await pool.end();
});

describe("appareils connectés", () => {
  it("liste un appareil par ligne, celui en cours d'abord ; déconnecté, il passe dans « déjà utilisés »", async () => {
    const phone = await connect(admin.userId, PHONE);
    const pc = await connect(admin.userId, PC);
    const a = await listDevices(admin.userId, phone.id);
    expect(a.connected.map((d) => [d.label, d.current])).toEqual([
      ["Safari sur iPhone", true],
      ["Chrome sur Windows", false],
    ]);
    expect(a.past).toEqual([]);
    expect(JSON.stringify(a)).not.toContain(pc.id);
    const other = a.connected[1]!;
    expect(await disconnectDevices(admin.userId, phone.id, other.ref, PHONE)).toBe(1);
    expect(await alive(pc.token)).toBe(false);
    expect(await alive(phone.token)).toBe(true);
    const b = await listDevices(admin.userId, phone.id);
    expect(b.past.map((d) => d.id)).toEqual([pc.deviceId]);
    // Un second appui ne ferme rien de plus.
    expect(await disconnectDevices(admin.userId, phone.id, other.ref, PHONE)).toBe(0);
  });

  // Audit 360°, chantier 08, tour 33 : l'accueil laissé ouvert se relit seul ; un ordinateur oublié ne reste pas connecté pour autant.
  it("une page relue toute seule n'est pas une activité : la session n'est pas prolongée", async () => {
    const { token, id } = await connect(admin.userId, PC);
    const now = Date.now();
    const old = { createdAt: new Date(now - 3_600_000), lastSeenAt: new Date(now - 3_000_000) };
    await db
      .update(schema.sessions)
      .set({ ...old, expiresAt: new Date(now + 600_000) })
      .where(eq(schema.sessions.id, id));
    const read = async () => (await db.select().from(schema.sessions).where(eq(schema.sessions.id, id)))[0]!;
    expect((await getSession(token, undefined, true))?.user.id).toBe(admin.userId);
    expect([(await read()).lastSeenAt, (await read()).expiresAt]).toEqual([old.lastSeenAt, new Date(now + 600_000)]);
    await getSession(token);
    expect((await read()).expiresAt.getTime()).toBeGreaterThan(now + 3_000_000);
  });

  it("« tous les autres » garde la session en cours et ne touche aucun autre compte", async () => {
    const phone = await connect(admin.userId, PHONE);
    const pc = await connect(admin.userId, PC);
    const pc2 = await connect(admin.userId, PC);
    const theirs = await connect(client.userId, PC);
    expect(await disconnectDevices(admin.userId, phone.id, null, PHONE)).toBe(2);
    expect(await Promise.all([phone, pc, pc2, theirs].map((x) => alive(x.token)))).toEqual([true, false, false, true]);
  });

  it("l'appareil en cours ne se déconnecte pas lui-même, même avec son repère", async () => {
    const phone = await connect(admin.userId, PHONE);
    const [me] = (await listDevices(admin.userId, phone.id)).connected;
    expect(await disconnectDevices(admin.userId, phone.id, me!.ref, PHONE)).toBe(0);
    expect(await alive(phone.token)).toBe(true);
  });

  it("une assistance ouverte sur l'appareil est montrée, fermée avec lui et inscrite au journal du client", async () => {
    const phone = await connect(admin.userId, PHONE);
    const pc = await connect(admin.userId, PC);
    const help = await startAssistance(admin.userId, client.org.id, {
      ...PC,
      reason: "Aide au planning",
      fromToken: pc.token,
    });
    const { connected } = await listDevices(admin.userId, phone.id);
    expect(connected).toHaveLength(2);
    expect(connected[1]!.assisting).toHaveLength(1);
    expect(await disconnectDevices(admin.userId, phone.id, connected[1]!.ref, PHONE)).toBe(1);
    expect(await alive(help.token)).toBe(false);
    const ends = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, client.org.id), eq(schema.auditLog.action, "platform.assistance_end")),
      );
    expect(ends).toHaveLength(1);
  });

  it("un compte ordinaire voit les siens, jamais l'assistance ouverte chez lui ni les appareils d'un autre", async () => {
    const mine = await connect(client.userId, PHONE);
    const old = await connect(client.userId, PC);
    const theirs = await connect(admin.userId, PC);
    const help = await startAssistance(admin.userId, client.org.id, {
      ...PC,
      reason: "Aide au planning",
      fromToken: theirs.token,
    });
    const { connected } = await listDevices(client.userId, mine.id);
    expect(connected.map((d) => [d.label, d.current, d.assisting])).toEqual([
      ["Safari sur iPhone", true, []],
      ["Chrome sur Windows", false, []],
    ]);
    const [, adminRef] = (await listDevices(admin.userId, "autre")).connected.map((d) => d.ref).concat("0");
    expect(await disconnectDevices(client.userId, mine.id, adminRef!, PHONE)).toBe(0);
    expect(await forgetDevice(client.userId, theirs.deviceId, PHONE)).toBe(false);
    expect(await disconnectDevices(client.userId, mine.id, null, PHONE)).toBe(1);
    expect(await Promise.all([mine, old, theirs, help].map((x) => alive(x.token)))).toEqual([true, false, true, true]);
  });

  it("« tous les autres » coupe les notifications des autres appareils, garde celles d'ici et des autres comptes", async () => {
    const phone = await connect(client.userId, PHONE);
    const push = (userId: string, organizationId: string, endpoint: string) => ({
      userId,
      organizationId,
      endpoint,
      p256dh: "p",
      auth: "a",
      label: "Appareil",
    });
    await db
      .insert(schema.pushSubscriptions)
      .values([
        push(client.userId, client.org.id, "https://push.test/ici"),
        push(client.userId, client.org.id, "https://push.test/perdu"),
        push(admin.userId, admin.org.id, "https://push.test/voisin"),
      ]);
    await disconnectDevices(client.userId, phone.id, null, PHONE, db, { endpoint: "https://push.test/ici", id: null });
    const left = await db.select().from(schema.pushSubscriptions);
    expect(left.map((p) => p.endpoint).sort()).toEqual(["https://push.test/ici", "https://push.test/voisin"]);
    // Appareil connu par sa seule ligne (application des stores) : gardé dans toutes les sociétés de la personne (v0.935).
    const here = left.find((p) => p.userId === client.userId)!;
    await db
      .insert(schema.pushSubscriptions)
      .values([
        push(client.userId, admin.org.id, "https://push.test/ici"),
        push(client.userId, admin.org.id, "https://push.test/perdu"),
      ]);
    await disconnectDevices(client.userId, phone.id, null, PHONE, db, { endpoint: null, id: here.id });
    const mine = await db
      .select()
      .from(schema.pushSubscriptions)
      .where(eq(schema.pushSubscriptions.userId, client.userId));
    expect(mine.map((p) => p.endpoint)).toEqual(["https://push.test/ici", "https://push.test/ici"]);
  });

  // Audit 360°, chantier 18, tour 2 (C18-028) : un téléphone perdu déconnecté seul continuait de recevoir les notifications.
  it("un seul appareil déconnecté : ses notifications s'arrêtent, sauf si un autre appareil connecté porte le même nom", async () => {
    await db.delete(schema.pushSubscriptions);
    const ici = await connect(client.userId, PC);
    const perdu = await connect(client.userId, {
      ...PHONE,
      userAgent: "Mozilla/5.0 (Linux; Android 14) AltairApp/haccp",
    });
    const jumeau = await connect(client.userId, PC);
    const push = (endpoint: string, label: string) => ({
      userId: client.userId,
      organizationId: client.org.id,
      endpoint,
      p256dh: "p",
      auth: "a",
      label,
    });
    await db
      .insert(schema.pushSubscriptions)
      .values([
        push("https://push.test/pc", "Chrome sur Windows"),
        push("https://push.test/perdu", "ALTAIR - HACCP sur Android"),
        push("https://push.test/ipad", "Safari sur iPhone/iPad"),
      ]);
    const restent = async () =>
      (await db.select().from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, client.userId)))
        .map((x) => x.endpoint.split("/").pop())
        .sort();
    const { connected } = await listDevices(client.userId, ici.id);
    const app = connected.find((d) => d.label === "ALTAIR - HACCP sur Android")!;
    expect(await disconnectDevices(client.userId, ici.id, app.ref, PC)).toBe(1);
    expect(await alive(perdu.token)).toBe(false);
    expect(await restent()).toEqual(["ipad", "pc"]);
    const autre = (await listDevices(client.userId, ici.id)).connected.find((d) => !d.current)!;
    expect(await disconnectDevices(client.userId, ici.id, autre.ref, PC)).toBe(1);
    expect(await alive(jumeau.token)).toBe(false);
    expect(await restent()).toEqual(["ipad", "pc"]);
    // Repère inconnu : rien n'est fermé ni coupé.
    expect(await disconnectDevices(client.userId, ici.id, "0".repeat(64), PC)).toBe(0);
    expect(await restent()).toEqual(["ipad", "pc"]);
  });

  it("oublier : refusé tant que l'appareil est connecté, puis accepté", async () => {
    const phone = await connect(admin.userId, PHONE);
    const pc = await connect(admin.userId, PC);
    expect(await forgetDevice(admin.userId, pc.deviceId, PHONE)).toBe(false);
    await disconnectDevices(admin.userId, phone.id, null, PHONE);
    expect(await forgetDevice(admin.userId, pc.deviceId, PHONE)).toBe(true);
    expect((await listDevices(admin.userId, phone.id)).past).toEqual([]);
  });

  it("dernière activité : notée au plus toutes les 5 minutes, pour tous les comptes", async () => {
    const phone = await connect(admin.userId, PHONE);
    const theirs = await connect(client.userId, PC);
    const seen = async (id: string) =>
      (await db.select().from(schema.sessions).where(eq(schema.sessions.id, id)))[0]!.lastSeenAt;
    await getSession(phone.token);
    expect(await seen(phone.id)).toBeNull();
    const old = new Date(Date.now() - 20 * 60_000);
    await db.update(schema.sessions).set({ createdAt: old });
    await getSession(phone.token);
    await getSession(theirs.token);
    expect((await seen(phone.id))!.getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect((await seen(theirs.id))!.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("libellé d'activité", () => {
    const now = new Date("2026-12-22T12:00:00Z");
    const ago = (m: number) => activityLabel(new Date(now.getTime() - m * 60_000), now);
    expect([ago(3), ago(12), ago(190), ago(4400)]).toEqual([
      "Actif maintenant",
      "Actif il y a 12 min",
      "Actif il y a 3 h",
      "Actif il y a 3 jours",
    ]);
  });
});
