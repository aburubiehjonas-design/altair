/**
 * Audit Marketing, lot 4 « Fidélité complète » (v0.584) :
 * - MK-08 : service web Apple Wallet (inscription du téléphone, cartes changées, carte à jour, notification APNs) ;
 * - MK-09 : numéro de carte lu dans le QR (bouton « Scanner une carte ») ;
 * - MK-14 : clients d'accord WhatsApp à joindre (liste et contacts .vcf, export journalisé).
 */
import http2 from "node:http2";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import forge from "node-forge";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveProgram } from "@/lib/services/marketing/loyalty";
import {
  appleWalletUpdates,
  createCardForCustomer,
  refreshApple,
  registerWalletDevice,
  unregisterWalletDevice,
  walletPassBySerial,
  walletSerialsForDevice,
  WALLET_MAX_DEVICES,
} from "@/lib/services/marketing/loyalty-cards";
import { createCustomer, setConsent } from "@/lib/services/reservations/customers";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { createReservation } from "@/lib/services/reservations/reservations";
import { whatsappContacts } from "@/lib/services/marketing/whatsapp";
import { appleWalletConfig } from "@/lib/wallet/config";
import { pushPassUpdates, tokenIsDead } from "@/lib/wallet/apns";
import { cardCodeFromQr } from "@/lib/loyalty/card-qr";
import { contactsVcf } from "@/lib/whatsapp/rules";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = "2026-12-18";
const PASS = "pass.fr.altair.test";
const DEVICE = "a1b2c3d4e5f6";
const PUSH = "ab".repeat(32);
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, code: string, serial: string;
const saved: Record<string, string | undefined> = {};

function testP12() {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 86_400_000);
  const attrs = [{ name: "commonName", value: `Pass Type ID: ${PASS}` }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], "", { algorithm: "3des" });
  return {
    p12: Buffer.from(forge.asn1.toDer(asn1).getBytes(), "binary").toString("base64"),
    pem: forge.pki.certificateToPem(cert),
    key: forge.pki.privateKeyToPem(keys.privateKey),
  };
}
const t = testP12();

beforeAll(async () => {
  for (const k of [
    "APPLE_WALLET_PASS_TYPE_ID",
    "APPLE_WALLET_TEAM_ID",
    "APPLE_WALLET_P12",
    "APPLE_WALLET_WWDR",
    "APP_URL",
  ])
    saved[k] = process.env[k];
  Object.assign(process.env, {
    APPLE_WALLET_PASS_TYPE_ID: PASS,
    APPLE_WALLET_TEAM_ID: "ABCDE12345",
    APPLE_WALLET_P12: t.p12,
    APPLE_WALLET_WWDR: Buffer.from(t.pem).toString("base64"),
    APP_URL: "https://altair.example",
  });
  await resetTestDatabase();
  A = await makeTenant("Lot4Mkt");
  const co = await createCompany(A.ctx, { legalName: "Lot4 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Fidèle" })).id;
  await saveProgram(A.ctx, {
    establishmentId: est,
    active: true,
    visitsPerReward: 5,
    rewardLabel: "Café offert",
    startsOn: "2026-12-01",
  });
  const c = await createCustomer(A.ctx, { lastName: "Wallet", firstName: "Léa" });
  code = await createCardForCustomer(A.ctx, { customerId: c.id, establishmentId: est });
  const [row] = await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.code, code));
  serial = row!.id;
});
afterAll(async () => {
  for (const [k, v] of Object.entries(saved))
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  await pool.end();
});

describe("audit Marketing lot 4 (v0.584)", () => {
  it("MK-08 : jeton par carte, inscription, cartes changées, carte à jour, désinscription", async () => {
    expect(appleWalletConfig()?.passTypeId).toBe(PASS);
    const u = await appleWalletUpdates(code);
    expect(u?.webServiceURL).toBe("https://altair.example/api/wallet/apple/ws");
    expect(u!.authenticationToken.length).toBeGreaterThanOrEqual(16);
    expect((await appleWalletUpdates(code))!.authenticationToken).toBe(u!.authenticationToken);
    const auth = `ApplePass ${u!.authenticationToken}`;
    const reg = { deviceLibraryId: DEVICE, passTypeId: PASS, serial, pushToken: PUSH };
    expect(await registerWalletDevice({ ...reg, authorization: "ApplePass mauvais-jeton-0000000" })).toBe(401);
    expect(await registerWalletDevice({ ...reg, passTypeId: "pass.autre", authorization: auth })).toBe(401);
    expect(await registerWalletDevice({ ...reg, pushToken: "x", authorization: auth })).toBe(400);
    expect(await registerWalletDevice({ ...reg, authorization: auth })).toBe(201);
    expect(await registerWalletDevice({ ...reg, authorization: auth })).toBe(200);
    const first = await walletSerialsForDevice(DEVICE, PASS, null);
    expect(first?.serialNumbers).toEqual([serial]);
    expect(await walletSerialsForDevice(DEVICE, PASS, first!.lastUpdated)).toBeNull();
    expect(await walletSerialsForDevice("inconnu", PASS, null)).toBeNull();
    // Tampon (ou récompense) : carte avancée, téléphone prévenu ; jeton refusé par Apple oublié.
    const pushed: string[] = [];
    await new Promise((r) => setTimeout(r, 5));
    await refreshApple(serial, db, async (tokens) => {
      pushed.push(...tokens);
      return tokens.map((token) => ({ token, status: 200 }));
    });
    expect(pushed).toEqual([PUSH]);
    expect((await walletSerialsForDevice(DEVICE, PASS, first!.lastUpdated))?.serialNumbers).toEqual([serial]);
    const pass = await walletPassBySerial(PASS, serial, auth, TODAY);
    expect(pass?.card).toMatchObject({ code, rewardLabel: "Café offert" });
    expect(await walletPassBySerial(PASS, serial, "ApplePass faux-faux-faux-faux", TODAY)).toBeNull();
    await refreshApple(serial, db, async (tokens) => tokens.map((token) => ({ token, status: 410 })));
    expect(await db.select().from(schema.loyaltyWalletRegistrations)).toEqual([]);
    expect(await registerWalletDevice({ ...reg, authorization: auth })).toBe(201);
    expect(await unregisterWalletDevice({ ...reg, authorization: auth })).toBe(200);
    expect(await walletSerialsForDevice(DEVICE, PASS, null)).toBeNull();
    const [card] = await db.select().from(schema.loyaltyCards).where(eq(schema.loyaltyCards.id, serial));
    expect(card!.appleWalletAt).not.toBeNull();
  });

  it("C13-070 : une carte garde les appareils les plus récents, jamais une liste sans fin", async () => {
    const auth = `ApplePass ${(await appleWalletUpdates(code))!.authenticationToken}`;
    const R = schema.loyaltyWalletRegistrations;
    for (let i = 0; i < WALLET_MAX_DEVICES + 3; i++) {
      const a = { deviceLibraryId: `appareil-${i}`, passTypeId: PASS, serial, pushToken: PUSH, authorization: auth };
      expect(await registerWalletDevice(a)).toBe(201);
      await new Promise((r) => setTimeout(r, 2));
    }
    const kept = (await db.select().from(R).where(eq(R.cardId, serial))).map((r) => r.deviceLibraryId);
    expect(kept).toHaveLength(WALLET_MAX_DEVICES);
    expect(kept).toContain(`appareil-${WALLET_MAX_DEVICES + 2}`);
    expect(kept).not.toContain("appareil-0");
    await db.delete(R);
  });

  it("MK-08 : notification APNs en HTTP/2 avec le certificat de la carte, sujet = Pass Type ID, contenu {}", async () => {
    const seen: { path: string; topic: string; body: string }[] = [];
    const server = http2.createSecureServer({ key: t.key, cert: t.pem, requestCert: true, rejectUnauthorized: false });
    server.on("stream", (stream, h) => {
      let body = "";
      stream.on("data", (c: Buffer) => (body += c.toString()));
      stream.on("end", () => {
        seen.push({ path: String(h[":path"]), topic: String(h["apns-topic"]), body });
        const dead = String(h[":path"]).endsWith("cd".repeat(32));
        stream.respond({ ":status": dead ? 410 : 200 });
        stream.end(dead ? JSON.stringify({ reason: "Unregistered" }) : "");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    try {
      const res = await pushPassUpdates(
        [PUSH, "cd".repeat(32), "pas-hexa"],
        appleWalletConfig()!,
        `https://127.0.0.1:${port}`,
      );
      expect(res.map((r) => r.status)).toEqual([200, 410, 400]);
      expect(res.filter(tokenIsDead).map((r) => r.token)).toEqual(["cd".repeat(32), "pas-hexa"]);
      expect(seen[0]).toEqual({ path: `/3/device/${PUSH}`, topic: PASS, body: "{}" });
    } finally {
      if (prev === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
      server.close();
    }
  });

  it("MK-09 : numéro de carte lu dans le QR", () => {
    expect(cardCodeFromQr("https://altair.paris/carte/K7QDM2XP9A")).toBe("K7QDM2XP9A");
    expect(cardCodeFromQr("k7qd-m2xp-9a")).toBe("K7QDM2XP9A");
    expect(cardCodeFromQr("https://altair.paris/tablette?code=K7PM-4QXT")).toBeNull();
    expect(cardCodeFromQr("K7QD0O1I")).toBeNull();
  });

  it("MK-14 : clients d'accord WhatsApp de l'établissement, un par numéro, export journalisé", async () => {
    await createDefaultServices(A.ctx, est, { serviceCapacity: 50 });
    const mk = async (lastName: string, phone: string, ok: boolean) => {
      const c = await createCustomer(A.ctx, { lastName, firstName: "Al", phone });
      if (ok) await setConsent(A.ctx, c.id, { email: false, sms: false, whatsapp: true, source: "ecrit" });
      await createReservation(A.ctx, {
        establishmentId: est,
        day: "2026-12-20",
        time: "12:30",
        covers: 2,
        name: lastName,
        phone,
      });
    };
    await mk("Bernard", "06 11 22 33 44", true);
    await mk("Durand", "06 55 66 77 88", false);
    const rows = await whatsappContacts(A.ctx, est, { exported: true });
    expect(rows).toEqual([{ firstName: "Al", lastName: "Bernard", number: "33611223344" }]);
    // Client avec une carte de fidélité, sans réservation : il a donné son accord ici, il doit être joignable (C04-079).
    const card = await createCustomer(A.ctx, { lastName: "Carte", firstName: "Zoé", phone: "06 99 88 77 66" });
    await setConsent(A.ctx, card.id, { email: false, sms: false, whatsapp: true, source: "ecrit" });
    await db.insert(schema.loyaltyCards).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      customerId: card.id,
      code: "WATEST1234",
      source: "equipe",
    });
    const only = { ...A.ctx, establishmentIds: [est] };
    expect((await whatsappContacts(only, est)).map((x) => x.lastName)).toEqual(["Bernard", "Carte"]);
    expect(contactsVcf(rows)).toContain("TEL;TYPE=CELL:+33611223344");
    await expect(whatsappContacts({ ...A.ctx, role: "viewer" }, est)).rejects.toMatchObject({
      permission: "customers.view",
    });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "whatsapp.contacts_export"),
        ),
      );
    expect(audit).toHaveLength(1);
  });
});
