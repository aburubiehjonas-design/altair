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

  it("une partie seulement : celles que le serveur dit finies s'effacent, les autres restent (C16-258)", async () => {
    const remove = vi.fn(async () => undefined);
    const list = [
      { id: "ios-1", data: { notice: "a" } },
      { id: 0, tag: "hygiene-0123456789abcdef", data: {} },
      { id: "inconnue", data: {} },
    ];
    const PushNotifications = {
      getDeliveredNotifications: async () => ({ notifications: list }),
      removeDeliveredNotifications: remove,
    };
    const cap = { isNativePlatform: () => true, isPluginAvailable: () => true, Plugins: { PushNotifications } };
    vi.stubGlobal("window", { Capacitor: cap });
    const phone = (await shownOnDevice())!;
    expect(phone.refs).toEqual(["a", "hygiene-0123456789abcdef"]);
    phone.drop([]);
    expect(remove).not.toHaveBeenCalled();
    phone.drop(phone.refs);
    expect(remove).toHaveBeenCalledWith({
      notifications: [{ id: "ios-1" }, { id: 0, tag: "hygiene-0123456789abcdef" }],
    });

    const [one, two] = [vi.fn(), vi.fn()];
    const shown = [
      { close: one, data: { notice: "a" } },
      { close: two, data: { notice: null } },
    ];
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", {
      serviceWorker: { getRegistration: async () => ({ getNotifications: async () => shown }) },
    });
    const pc = (await shownOnDevice())!;
    expect(pc.refs).toEqual(["a"]);
    pc.drop(["a"]);
    expect([one.mock.calls.length, two.mock.calls.length]).toEqual([1, 0]);
  });
});
