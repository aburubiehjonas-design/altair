import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANDROID_CHANNELS, registerDevice } from "@/lib/notify/android-channels";
import { sendNativePush } from "@/lib/notify/native-push";

/** Depuis Android 8, le canal décide du son, pas la priorité du message (audit 360°, chantier 16, tour 36). */
describe("canaux de notification Android", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("l'application crée les trois canaux avant de demander le jeton", async () => {
    const done: string[] = [];
    await registerDevice(
      {
        createChannel: async (c) => void done.push(`${c.id}:${c.importance}`),
        register: async () => void done.push("jeton"),
      },
      "android",
    );
    expect(done).toEqual(["altair_urgent:4", "altair_normal:3", "altair_discret:2", "jeton"]);
  });

  it("canal refusé, application ancienne ou iPhone : l'appareil s'enregistre quand même", async () => {
    const register = vi.fn(async () => undefined);
    const createChannel = vi.fn(async () => {
      throw new Error("unavailable");
    });
    await registerDevice({ createChannel, register }, "android");
    await registerDevice({ register }, "android");
    expect(createChannel).toHaveBeenCalledTimes(3);
    await registerDevice({ createChannel, register }, "ios");
    expect(createChannel).toHaveBeenCalledTimes(3);
    expect(register).toHaveBeenCalledTimes(3);
  });

  it("chaque alerte part dans le canal de son niveau", async () => {
    const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
    vi.stubEnv(
      "ALTAIR_FCM_SERVICE_ACCOUNT",
      Buffer.from(
        JSON.stringify({ project_id: "altair", client_email: "x@altair.iam.gserviceaccount.com", private_key: key }),
      ).toString("base64"),
    );
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: { body: BodyInit }) => {
      if (!url.includes("messages:send")) return Response.json({ access_token: "a", expires_in: 3600 });
      sent.push(JSON.parse(String(init.body)).message.android.notification.channel_id);
      return Response.json({ name: "ok" });
    });
    for (const level of ["urgent", "normal", "discret", undefined] as const)
      expect(
        await sendNativePush({ kind: "fcm", token: "t" }, { title: "t", body: "b", href: null, level }, false),
      ).toEqual({ ok: true });
    expect(sent).toEqual([
      ANDROID_CHANNELS.urgent.id,
      ANDROID_CHANNELS.normal.id,
      ANDROID_CHANNELS.discret.id,
      ANDROID_CHANNELS.normal.id,
    ]);
  });
});
