import { describe, expect, it } from "vitest";
import { safeEndpoint } from "@/lib/notify/push";

describe("adresse d'envoi des notifications (tour 9 sécurité)", () => {
  it("accepte les services d'envoi des navigateurs", () => {
    for (const ok of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/QGx",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
    ])
      expect(safeEndpoint(ok), ok).toBe(true);
  });
  it("refuse toute autre adresse, même un nom qui pointe vers le serveur", () => {
    for (const bad of [
      "https://127.0.0.1.nip.io/x",
      "https://localtest.me/x",
      "https://evil.example/fcm.googleapis.com/x",
      "https://fcm.googleapis.com.evil.example/x",
      "https://notfcm.googleapis.com/x",
      "http://fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "https://user@fcm.googleapis.com/x",
      "https://127.0.0.1/x",
      "https://[::1]/x",
      `https://fcm.googleapis.com/${"a".repeat(1000)}`,
      "pas une adresse",
    ])
      expect(safeEndpoint(bad), bad).toBe(false);
  });
});

describe("lien d'une notification (tour 9 sécurité)", () => {
  it("refuse un lien qui deviendrait une autre adresse une fois nettoyé par le navigateur", async () => {
    const { safeNotificationHref } = await import("@/lib/notify/notification-href");
    expect(safeNotificationHref("/haccp/temperatures?x=1")).toBe("/haccp/temperatures?x=1");
    for (const bad of ["/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "//evil.example", "/\\evil.example"])
      expect(safeNotificationHref(bad), JSON.stringify(bad)).toBeNull();
  });
});
