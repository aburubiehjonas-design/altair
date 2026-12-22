import { describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import {
  isNativeEndpoint,
  nativeEndpoint,
  nativePushReady,
  readApnsP8,
  apnsKeyProblem,
  parseNativeEndpoint,
  sendNativePush,
  sentNativeLog,
} from "@/lib/notify/native-push";
import { safeNotificationHref } from "@/lib/notify/notification-href";
import { STORE_APPS, STORE_HOST } from "@/lib/pwa/store-apps";
import data from "@/lib/pwa/store-apps.json";

const fcm = "c".repeat(22) + ":APA91b" + "Z".repeat(140);
const apns = "0f".repeat(32);

describe("notifications des applications des stores (v0.414)", () => {
  it("adresses d'appareil : Firebase (Android) et APNs (iPhone, identifiant de l'application)", () => {
    expect(nativeEndpoint("android", fcm, "fr.ajm.altair.haccp")).toBe(`fcm:${fcm}`);
    expect(nativeEndpoint("ios", apns.toUpperCase(), "fr.ajm.altair.haccp")).toBe(`apns:fr.ajm.altair.haccp:${apns}`);
    expect(nativeEndpoint("android", "court", "fr.ajm.altair.haccp")).toBeNull();
    expect(nativeEndpoint("android", `${fcm}/../x`, "fr.ajm.altair.haccp")).toBeNull();
    expect(nativeEndpoint("ios", "zz".repeat(32), "fr.ajm.altair.haccp")).toBeNull();
    expect(nativeEndpoint("ios", apns, "pas un identifiant")).toBeNull();
    expect(parseNativeEndpoint(`fcm:${fcm}`)).toEqual({ kind: "fcm", token: fcm });
    expect(parseNativeEndpoint(`apns:fr.ajm.altair.haccp:${apns}`)).toEqual({
      kind: "apns",
      topic: "fr.ajm.altair.haccp",
      token: apns,
    });
    expect(parseNativeEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBeNull();
    expect(parseNativeEndpoint("apns:evil/../x:00")).toBeNull();
    expect(isNativeEndpoint("https://web.push.apple.com/x")).toBe(false);
  });

  it("transport simulé : rien ne part ; sans clé : refus propre, jamais d'erreur levée", async () => {
    sentNativeLog.length = 0;
    expect(await sendNativePush({ kind: "fcm", token: fcm }, { title: "T", body: "B", href: "/haccp" }, true)).toEqual({
      ok: true,
    });
    expect(sentNativeLog).toHaveLength(1);
    const env = { ...process.env };
    delete process.env.ALTAIR_FCM_SERVICE_ACCOUNT;
    delete process.env.ALTAIR_APNS_KEY_P8;
    expect(nativePushReady()).toEqual({ android: false, ios: false });
    const r = await sendNativePush(
      { kind: "apns", topic: "fr.ajm.altair.haccp", token: apns },
      { title: "T", body: "B", href: null },
      false,
    );
    expect(r).toMatchObject({ ok: false, gone: false });
    expect((r as { error: string }).error).toContain("clé APNs absente");
    // Clés lues en base64 (une ligne dans .env) et contrôlées.
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" })
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString();
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 })
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString();
    process.env.ALTAIR_APNS_KEY_P8 = Buffer.from(ec).toString("base64");
    process.env.ALTAIR_APNS_KEY_ID = "ABCDE12345";
    process.env.ALTAIR_APNS_TEAM_ID = "TEAM123456";
    process.env.ALTAIR_FCM_SERVICE_ACCOUNT = Buffer.from(
      JSON.stringify({ project_id: "altair", client_email: "x@altair.iam.gserviceaccount.com", private_key: rsa }),
    ).toString("base64");
    expect(nativePushReady()).toEqual({ android: true, ios: true });
    process.env.ALTAIR_APNS_KEY_ID = "court";
    expect(nativePushReady().ios).toBe(false);
    process.env = env;
    // Lot 4 des applis (v0.781) : clé collée telle quelle, ou seulement son milieu (base64 sans les lignes BEGIN/END).
    const middle = ec
      .split("\n")
      .filter((l) => l && !l.startsWith("-----"))
      .join("");
    for (const v of [
      Buffer.from(ec).toString("base64"),
      ec,
      middle,
      Buffer.from(Buffer.from(ec).toString("base64")).toString("base64"),
    ])
      expect(readApnsP8(v)).toContain("BEGIN PRIVATE KEY");
    expect(readApnsP8(rsa)).toBeNull();
    // v0.789 : fichier collé sur une ligne (espaces ou « \\n » à la place des retours), tel quel ou en base64.
    const oneLine = ec.trim().split("\n").join(" ");
    for (const v of [oneLine, Buffer.from(oneLine).toString("base64"), ec.trim().split("\n").join("\\n")])
      expect(readApnsP8(v)).toContain("BEGIN PRIVATE KEY");
    // v0.790 : milieu du fichier (4 lignes, retours compris) passé en base64 par le déploiement, comme en production.
    expect(
      readApnsP8(
        Buffer.from(
          ec
            .split("\n")
            .filter((l) => l && !l.startsWith("-----"))
            .join("\n") + "\n",
        ).toString("base64"),
      ),
    ).toContain("BEGIN PRIVATE KEY");
    const saved = { ...process.env };
    process.env.ALTAIR_APNS_TEAM_ID = "TEAM123456";
    process.env.ALTAIR_APNS_KEY_ID = "ABCDE12345";
    process.env.ALTAIR_APNS_KEY_P8 = Buffer.from(oneLine).toString("base64");
    expect(apnsKeyProblem()).toBeNull();
    process.env.ALTAIR_APNS_KEY_ID = "ABC";
    expect(apnsKeyProblem()).toContain("3 caractères au lieu de 10");
    process.env.ALTAIR_APNS_KEY_ID = "ABCDE12345";
    process.env.ALTAIR_APNS_KEY_P8 = Buffer.from("x".repeat(200)).toString("base64");
    expect(apnsKeyProblem()).toMatch(
      /^Clé d'envoi Apple illisible \(\d+ caractères, contenu sans lignes BEGIN\/END\)\.$/,
    );
    process.env = saved;
    expect(readApnsP8("abcd")).toBeNull();
    expect(readApnsP8(undefined)).toBeNull();
  });

  it("lien d'une notification : page interne seulement", () => {
    expect(safeNotificationHref("/haccp?e=1")).toBe("/haccp?e=1");
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil", "javascript:alert(1)", 42, null])
      expect(safeNotificationHref(bad)).toBeNull();
  });

  it("APP-001 : les applications ouvrent altair.paris et gardent l'ancienne adresse permise", () => {
    expect(STORE_HOST).toBe("https://altair.paris");
    expect(data.legacyHosts).toEqual(["altair.klencio.fr"]);
    expect(STORE_APPS).toHaveLength(5);
  });
});
