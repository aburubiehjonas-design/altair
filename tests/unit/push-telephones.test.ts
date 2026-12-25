import { generateKeyPairSync } from "node:crypto";
import { createServer, type Http2Server, type ServerHttp2Session, type ServerHttp2Stream } from "node:http2";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendNativePush } from "@/lib/notify/native-push";

/**
 * Envoi vers les applications des stores (audit 360°, chantier 16, tour 52) : vrai protocole HTTP/2 vers un faux service Apple
 * local, et réponses de Firebase telles que sa documentation les décrit. Rien ne sort de la machine.
 */
const net = vi.hoisted(() => ({ port: 0, opened: 0 }));
vi.mock("node:http2", async (original) => {
  const h2 = await original<typeof import("node:http2")>();
  const connect = () => {
    net.opened++;
    const s = h2.connect(`http://127.0.0.1:${net.port}`);
    const request = s.request.bind(s);
    s.request = (...a) => {
      const r = request(...a);
      const wait = r.setTimeout.bind(r);
      r.setTimeout = (_ms, cb) => wait(200, cb); // 15 s en vrai.
      return r;
    };
    return s;
  };
  return { ...h2, default: { ...h2, connect }, connect };
});

const token = "0f".repeat(32);
const apns = { kind: "apns" as const, topic: "fr.ajm.altair.haccp", token };
const fcm = { kind: "fcm" as const, token: "c".repeat(22) + ":APA91b" + "Z".repeat(140) };
const alert = {
  title: "Chambre froide : 9,4 °C",
  body: "À vérifier",
  href: "/haccp",
  level: "urgent" as const,
  tag: "t1",
};
const before = { ...process.env };
const pem = (k: { export: (o: { type: "pkcs8"; format: "pem" }) => string | Buffer }) =>
  k.export({ type: "pkcs8", format: "pem" }).toString();

let server: Http2Server;
const sessions: ServerHttp2Session[] = [];
let answer: (s: ServerHttp2Stream) => void;
let received: { headers: Record<string, unknown>; body: string }[] = [];
const ok = (s: ServerHttp2Stream) => {
  s.respond({ ":status": 200 });
  s.end();
};

beforeAll(async () => {
  server = createServer();
  server.on("session", (s) => sessions.push(s));
  server.on("stream", (s, headers) => {
    s.on("error", () => {});
    let body = "";
    s.setEncoding("utf8").on("data", (c: string) => (body += c));
    s.on("end", () => {
      received.push({ headers, body });
      answer(s);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  net.port = (server.address() as AddressInfo).port;
  process.env.ALTAIR_APNS_KEY_P8 = Buffer.from(
    pem(generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey),
  ).toString("base64");
  process.env.ALTAIR_APNS_KEY_ID = "ABCDE12345";
  process.env.ALTAIR_APNS_TEAM_ID = "TEAM123456";
  process.env.ALTAIR_FCM_SERVICE_ACCOUNT = Buffer.from(
    JSON.stringify({
      project_id: "essai",
      client_email: "x@essai.test",
      private_key: pem(generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey),
    }),
  ).toString("base64");
});
afterAll(() => {
  process.env = before;
  for (const s of sessions) s.destroy();
  server.close();
});
beforeEach(() => {
  received = [];
  answer = ok;
});
afterEach(() => void vi.unstubAllGlobals());

describe("iPhone : la connexion gardée vers Apple", () => {
  it("l'alerte arrive entière, sur la même connexion", async () => {
    expect(await sendNativePush(apns, alert, false)).toEqual({ ok: true });
    expect(await sendNativePush(apns, alert, false)).toEqual({ ok: true });
    expect(net.opened).toBe(1);
    expect(received[0]!.headers).toMatchObject({
      ":path": `/3/device/${token}`,
      "apns-topic": "fr.ajm.altair.haccp",
      "apns-priority": "10",
      "apns-collapse-id": "t1",
    });
    expect(JSON.parse(received[0]!.body)).toMatchObject({
      aps: { alert: { title: alert.title, body: alert.body }, "interruption-level": "time-sensitive" },
      href: "/haccp",
    });
  });

  it("connexion coupée pendant l'envoi : l'alerte repart tout de suite sur une neuve", async () => {
    const start = net.opened;
    let first = true;
    answer = (s) => {
      if (!first) return ok(s);
      first = false;
      s.session!.destroy();
    };
    expect(await sendNativePush(apns, alert, false)).toEqual({ ok: true });
    expect(net.opened).toBe(start + 1);
  });

  it("Apple ne répond plus : la connexion morte n'est pas réutilisée au nouvel essai", async () => {
    const start = net.opened;
    const dead = sessions.at(-1);
    answer = (s) => (s.session === dead ? undefined : ok(s));
    expect(await sendNativePush(apns, alert, false)).toEqual({
      ok: false,
      gone: false,
      error: "Apple : pas de réponse.",
    });
    expect(await sendNativePush(apns, alert, false)).toEqual({ ok: true });
    expect(net.opened).toBe(start + 1);
  });

  it("Apple coupe à chaque fois : un seul essai de plus, puis l'échec est noté", async () => {
    answer = (s) => s.session!.destroy();
    expect(await sendNativePush(apns, alert, false)).toMatchObject({ ok: false, gone: false });
    expect(received).toHaveLength(2);
  });

  it("application désinstallée : l'appareil est retiré", async () => {
    answer = (s) => {
      s.respond({ ":status": 410 });
      s.end(JSON.stringify({ reason: "Unregistered" }));
    };
    expect(await sendNativePush(apns, alert, false)).toMatchObject({ ok: false, gone: true });
  });
});

describe("Android : le 404 de Firebase", () => {
  const reply = (status: number, error: object) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("oauth2")
          ? Response.json({ access_token: "essai", expires_in: 3600 })
          : Response.json({ error }, { status }),
      ),
    );
  it("jeton périmé : l'appareil est retiré", async () => {
    reply(404, {
      status: "NOT_FOUND",
      message: "Requested entity was not found.",
      details: [{ errorCode: "UNREGISTERED" }],
    });
    expect(await sendNativePush(fcm, alert, false)).toMatchObject({ ok: false, gone: true });
  });
  it("projet introuvable : les appareils sont gardés", async () => {
    reply(404, { status: "NOT_FOUND", message: "Requested entity was not found." });
    expect(await sendNativePush(fcm, alert, false)).toEqual({
      ok: false,
      gone: false,
      error: "Firebase : erreur 404 NOT_FOUND",
    });
  });
});
