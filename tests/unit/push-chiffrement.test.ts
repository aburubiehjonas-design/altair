import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import webpush, { type PushSubscription, type RequestOptions } from "web-push";
import { generatePushKeys, sendPush } from "@/lib/notify/push";

/**
 * Envoi vers un téléphone, de bout en bout (audit 360°, chantier 16, tour 51) : le vrai chiffrement de Web Push (RFC 8291) et la
 * vraie signature VAPID. L'appareil d'essai déchiffre avec sa clé ce que le service de Google recevrait. Seul le réseau est coupé.
 */
const ece = createRequire(createRequire(import.meta.url).resolve("web-push"))("http_ece") as {
  decrypt: (body: Buffer, o: { version: string; privateKey: unknown; authSecret: string }) => Buffer;
};
let sent: ReturnType<typeof webpush.generateRequestDetails>[] = [];
const before = process.env.ALTAIR_PUSH_TRANSPORT;
beforeEach(() => {
  sent = [];
  delete process.env.ALTAIR_PUSH_TRANSPORT;
  vi.spyOn(webpush, "sendNotification").mockImplementation(async (s, p, o) => {
    sent.push(webpush.generateRequestDetails(s as PushSubscription, p as string, o as RequestOptions));
    return { statusCode: 201, body: "", headers: {} };
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  if (before !== undefined) process.env.ALTAIR_PUSH_TRANSPORT = before;
});

describe("envoi chiffré vers un appareil", () => {
  it("l'appareil relit l'alerte entière, le service de Google ne la voit pas, la signature est juste", async () => {
    const device = createECDH("prime256v1");
    device.generateKeys();
    const auth = randomBytes(16).toString("base64url");
    const keys = generatePushKeys();
    const payload = {
      title: `Chambre froide : 9,4 °C — ${"é".repeat(170)}`,
      body: "Température hors plage, à vérifier. ".repeat(14).slice(0, 500),
      href: `/api/notifications/ouvrir?societe=${crypto.randomUUID()}&vers=${encodeURIComponent("/haccp?e=1#sonde")}`,
      level: "urgent" as const,
      notice: crypto.randomUUID(),
    };
    const target = {
      endpoint: "https://fcm.googleapis.com/fcm/send/essai",
      p256dh: device.getPublicKey("base64url"),
      auth,
    };
    expect(await sendPush(target, payload, keys, "mailto:essai@test.local")).toEqual({ ok: true });
    const { body, headers } = sent[0]! as { body: Buffer; headers: Record<string, string> };
    // Au-delà de 4 096 octets, Google et Apple refusent l'envoi.
    expect(body.length).toBeLessThan(4096);
    expect(body.includes("Chambre froide")).toBe(false);
    expect(headers).toMatchObject({ Urgency: "high", TTL: 86_400, "Content-Encoding": "aes128gcm" });
    const read = ece.decrypt(body, { version: "aes128gcm", privateKey: device, authSecret: auth });
    expect(JSON.parse(read.toString("utf8"))).toEqual(payload);

    const jwt = /t=([^,]+), k=(.+)$/.exec(headers.Authorization!)!;
    expect(jwt[2]).toBe(keys.publicKey);
    const [head, claims, sig] = jwt[1]!.split(".");
    const said = JSON.parse(Buffer.from(claims!, "base64url").toString());
    expect(said).toMatchObject({ aud: "https://fcm.googleapis.com", sub: "mailto:essai@test.local" });
    expect(said.exp * 1000 - Date.now()).toBeLessThanOrEqual(24 * 3_600_000);
    const pub = Buffer.from(keys.publicKey, "base64url");
    const key = createPublicKey({
      format: "jwk",
      key: {
        kty: "EC",
        crv: "P-256",
        x: pub.subarray(1, 33).toString("base64url"),
        y: pub.subarray(33).toString("base64url"),
      },
    });
    const ok = verify(
      "sha256",
      Buffer.from(`${head}.${claims}`),
      { key, dsaEncoding: "ieee-p1363" },
      Buffer.from(sig!, "base64url"),
    );
    expect(ok).toBe(true);
  });
});
