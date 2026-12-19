import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  APP_SESSION_DAYS,
  APP_SESSION_MAX_DAYS,
  appSessionExpiry,
  THROTTLE_MAX_FAILURES,
  createUser,
  getSession,
  hashToken,
  login,
} from "@/lib/services/core/auth";
import { resetTestDatabase } from "./helpers";

// Audit des applis v0.571, lot 2 (AP-05) : rester connecté dans les applis des stores. Comptes fictifs uniquement.
const PW = "MotDePasseTest-123";
const APP_UA = "Mozilla/5.0 (iPhone) AltairApp/planning";
const DAY = 86_400_000;

beforeAll(async () => {
  await resetTestDatabase();
});
afterAll(async () => {
  await pool.end();
});

describe("Session des applications des stores", () => {
  it("30 jours dans une appli, 12 heures dans un navigateur", async () => {
    await createUser({ email: "appli@test.local", displayName: "Appli", password: PW });
    const app = await login("appli@test.local", PW, { ip: "10.9.0.1", userAgent: APP_UA });
    const web = await login("appli@test.local", PW, { ip: "10.9.0.1", userAgent: "Mozilla/5.0 Safari" });
    if (app.ok !== true || web.ok !== true) throw new Error("connexion refusée");
    expect(Math.round((app.expiresAt.getTime() - Date.now()) / DAY)).toBe(APP_SESSION_DAYS);
    expect(Math.round((web.expiresAt.getTime() - Date.now()) / 3_600_000)).toBe(12);
  });

  it("prolongée à l'usage dans l'appli, pas dans un navigateur ni en assistance", async () => {
    await createUser({ email: "glisse@test.local", displayName: "Glisse", password: PW });
    const app = await login("glisse@test.local", PW, { ip: "10.9.1.1", userAgent: APP_UA });
    const web = await login("glisse@test.local", PW, { ip: "10.9.1.1", userAgent: "Mozilla/5.0 Safari" });
    if (app.ok !== true || web.ok !== true) throw new Error("connexion refusée");
    const soon = new Date(Date.now() + 3 * DAY);
    for (const t of [app.token, web.token])
      await db
        .update(schema.sessions)
        .set({ expiresAt: soon })
        .where(eq(schema.sessions.id, hashToken(t)));
    const a = await getSession(app.token);
    expect(Math.round((a!.session.expiresAt.getTime() - Date.now()) / DAY)).toBe(APP_SESSION_DAYS);
    const w = await getSession(web.token);
    expect(w!.session.expiresAt.getTime()).toBe(soon.getTime());
  });

  it("jamais plus de 90 jours après la connexion (audit cyber CY-06)", async () => {
    await createUser({ email: "plafond@test.local", displayName: "Plafond", password: PW });
    const app = await login("plafond@test.local", PW, { ip: "10.9.3.1", userAgent: APP_UA });
    if (app.ok !== true) throw new Error("connexion refusée");
    // Connexion faite il y a 85 jours, session qui expire dans 2 jours : prolongée jusqu'au 90e jour seulement.
    const created = new Date(Date.now() - 85 * DAY);
    await db
      .update(schema.sessions)
      .set({ createdAt: created, expiresAt: new Date(Date.now() + 2 * DAY) })
      .where(eq(schema.sessions.id, hashToken(app.token)));
    const a = await getSession(app.token);
    expect(a!.session.expiresAt.getTime()).toBe(created.getTime() + APP_SESSION_MAX_DAYS * DAY);
    expect(appSessionExpiry(new Date(0), new Date(200 * DAY)).getTime()).toBe(APP_SESSION_MAX_DAYS * DAY);
  });

  it("Wi-Fi bloqué par les erreurs des autres : un appareil connu du compte passe, un inconnu non", async () => {
    const id = await createUser({ email: "wifi@test.local", displayName: "Wifi", password: PW });
    await db
      .insert(schema.knownDevices)
      .values({ userId: id, tokenHash: hashToken("telephone-connu-0123456789abcd"), label: "Test" });
    for (let i = 0; i < THROTTLE_MAX_FAILURES; i++)
      await login(`voisin${i}@test.local`, "Mauvais-mot-2-passe", { ip: "10.9.2.1", userAgent: APP_UA });
    expect(await login("wifi@test.local", PW, { ip: "10.9.2.1", userAgent: APP_UA })).toMatchObject({
      ok: false,
      reason: "throttled",
    });
    const known = await login("wifi@test.local", PW, {
      ip: "10.9.2.1",
      userAgent: APP_UA,
      deviceToken: "telephone-connu-0123456789abcd",
    });
    expect(known.ok).toBe(true);
  });
});
