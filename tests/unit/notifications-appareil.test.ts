import { afterEach, describe, expect, it, vi } from "vitest";
import { shownOnDevice } from "@/lib/notifications/delivered";

afterEach(() => vi.unstubAllGlobals());

describe("alertes affichées par l'appareil", () => {
  it("application des stores : tout s'efface, seulement s'il y en a", async () => {
    const remove = vi.fn(async () => undefined);
    let list: unknown[] = [];
    const PushNotifications = {
      getDeliveredNotifications: async () => ({ notifications: list }),
      removeAllDeliveredNotifications: remove,
    };
    const cap = { isNativePlatform: () => true, isPluginAvailable: () => true, Plugins: { PushNotifications } };
    vi.stubGlobal("window", { Capacitor: cap });
    expect(await shownOnDevice()).toBeNull();
    list = [{ id: "1" }];
    (await shownOnDevice())!.clear();
    expect(remove).toHaveBeenCalledOnce();
    cap.isPluginAvailable = () => false;
    expect(await shownOnDevice()).toBeNull();
  });

  it("navigateur : ferme celles vues au départ ; sans service de notifications, rien", async () => {
    const close = vi.fn();
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", {
      serviceWorker: { getRegistration: async () => ({ getNotifications: async () => [{ close }, { close }] }) },
    });
    (await shownOnDevice())!.clear();
    expect(close).toHaveBeenCalledTimes(2);
    vi.stubGlobal("navigator", {});
    expect(await shownOnDevice()).toBeNull();
  });
});
