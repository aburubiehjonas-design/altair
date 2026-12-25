import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import {
  MAX_DEVICES_PER_USER,
  deviceLabel,
  forgetKnownDevice,
  listKnownDevices,
  noteLoginDevice,
} from "@/lib/services/account/login-devices";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (P0 §24, ADR-181).
let A: Awaited<ReturnType<typeof makeTenant>>;
const PC = {
  ip: "203.0.113.10",
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
};
const PHONE = {
  ip: "198.51.100.7",
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Appareils");
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "boite@example.com", senderName: "Le Soleil d'Or", appUrl: "https://altair.example" },
  });
});
afterAll(async () => {
  await pool.end();
});

const alerts = () =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.kind, "connexion_nouvel_appareil")));
const mails = () =>
  db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.kind, "connexion_nouvel_appareil"));

describe("alerte de connexion depuis un nouvel appareil", () => {
  it("nom lisible de l'appareil", () => {
    expect(deviceLabel(PC.userAgent)).toBe("Chrome sur Windows");
    expect(deviceLabel(PHONE.userAgent)).toBe("Safari sur iPhone");
    expect(deviceLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Gecko/20100101 Firefox/133.0")).toBe(
      "Firefox sur Mac",
    );
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36 Edg/131.0")).toBe("Edge sur Windows");
    expect(deviceLabel(null)).toBe("Appareil inconnu");
    // Application des stores : son nom, pour distinguer deux applications du même téléphone (C18-027).
    const app = (ua: string) => deviceLabel(`${ua} AltairApp/haccp AltairAppVersion/1.2.0`);
    expect(app("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("ALTAIR - HACCP sur iPhone");
    expect(app("Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36")).toBe("ALTAIR - HACCP sur Android");
    expect(app("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("ALTAIR - HACCP sur iPad");
  });

  it("tout premier appareil du compte : appris sans alerte", async () => {
    const r = await noteLoginDevice(A.userId, null, PC);
    expect(r).toMatchObject({ isNew: true, alerted: false, mailOrganizationId: null });
    expect(r.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await alerts()).toHaveLength(0);
    // Le jeton n'est jamais stocké en clair.
    const [row] = await db.select().from(schema.knownDevices).where(eq(schema.knownDevices.userId, A.userId));
    expect(row!.tokenHash).not.toBe(r.token);
    expect(row!.label).toBe("Chrome sur Windows");
  });

  it("même appareil (cookie présenté) : reconnu, aucune alerte", async () => {
    const [first] = await listKnownDevices(A.userId, null);
    const again = await noteLoginDevice(A.userId, (await noteLoginDevice(A.userId, null, PC)).token, PC);
    expect(again.isNew).toBe(false);
    expect(again.alerted).toBe(false);
    expect(first).toBeDefined();
  });

  it("nouvel appareil : cloche + e-mail avec l'appareil, la date et l'adresse IP", async () => {
    const before = (await alerts()).length;
    const r = await noteLoginDevice(A.userId, null, PHONE, db, new Date("2026-12-01T19:30:00Z"));
    expect(r).toMatchObject({ isNew: true, alerted: true, mailOrganizationId: A.org.id });
    const a = await alerts();
    expect(a.length).toBe(before + 1);
    expect(a.at(-1)!.title).toBe("Nouvelle connexion à votre compte : Safari sur iPhone");
    expect(a.at(-1)!.href).toBe("/profil");
    const m = (await mails()).at(-1)!;
    expect(m.subject).toBe("Nouvelle connexion à votre compte ALTAIR");
    expect(m.text).toContain("Safari sur iPhone");
    expect(m.text).toContain("198.51.100.7");
    expect(m.text).toContain("20:30"); // heure de Paris
    expect(m.text).toContain("https://altair.example/profil");
    expect(m.text).not.toContain("mot de passe :"); // jamais de mot de passe demandé
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.userId, A.userId), eq(schema.auditLog.action, "auth.new_device")));
    expect(audit.length).toBeGreaterThan(0);
  });

  it("cookie inconnu ou d'un autre compte : traité comme un nouvel appareil", async () => {
    const B = await makeTenant("Autre");
    const tokenB = (await noteLoginDevice(B.userId, null, PC)).token;
    const r = await noteLoginDevice(A.userId, tokenB, PC);
    expect(r.isNew).toBe(true);
    expect(r.token).not.toBe(tokenB);
    const garbage = await noteLoginDevice(A.userId, "pas un jeton !", PC);
    expect(garbage.isNew).toBe(true);
  });

  it("liste des appareils, appareil courant repéré, oubli (seulement les siens)", async () => {
    const r = await noteLoginDevice(A.userId, null, PHONE);
    const list = await listKnownDevices(A.userId, r.token);
    expect(list.filter((d) => d.current)).toHaveLength(1);
    const mine = list.find((d) => d.current)!;
    const B = await makeTenant("Voisin");
    expect(await forgetKnownDevice(B.userId, mine.id, PC)).toBe(false);
    expect(await forgetKnownDevice(A.userId, mine.id, PC)).toBe(true);
    expect((await listKnownDevices(A.userId, r.token)).some((d) => d.id === mine.id)).toBe(false);
    // Oublié : la prochaine connexion avec ce cookie redéclenche l'alerte.
    expect((await noteLoginDevice(A.userId, r.token, PHONE)).alerted).toBe(true);
  });

  it(`au plus ${MAX_DEVICES_PER_USER} appareils gardés par compte`, async () => {
    for (let i = 0; i < MAX_DEVICES_PER_USER + 3; i++)
      await noteLoginDevice(A.userId, null, { ip: null, userAgent: `Robot-${i}` });
    expect((await listKnownDevices(A.userId, null)).length).toBe(MAX_DEVICES_PER_USER);
  });
});
