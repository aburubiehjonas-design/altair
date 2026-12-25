import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import webpush from "web-push";
import { sendPush } from "@/lib/notify/push";

/** Un Android en veille retient une notification « normale » jusqu'à son réveil (audit 360°, chantier 16, tour 35). */
vi.mock("web-push", () => ({ default: { sendNotification: vi.fn(async () => ({})) } }));

describe("urgence donnée au service du navigateur", () => {
  const before = process.env.ALTAIR_PUSH_TRANSPORT;
  beforeEach(() => void delete process.env.ALTAIR_PUSH_TRANSPORT);
  afterEach(
    () =>
      void (before === undefined
        ? delete process.env.ALTAIR_PUSH_TRANSPORT
        : (process.env.ALTAIR_PUSH_TRANSPORT = before)),
  );

  it.each([
    ["urgent", "high"],
    ["normal", "high"],
    ["discret", "normal"],
  ] as const)("alerte « %s » : %s", async (level, urgency) => {
    const target = { endpoint: "https://fcm.googleapis.com/fcm/send/x", p256dh: "p", auth: "a" };
    const keys = { publicKey: "k", privateKey: "s" };
    expect(await sendPush(target, { title: "t", body: "b", href: null, level }, keys, "mailto:x@test.local")).toEqual({
      ok: true,
    });
    expect(vi.mocked(webpush.sendNotification).mock.lastCall![2]).toMatchObject({ urgency, TTL: 86_400 });
  });
});
