import { describe, expect, it } from "vitest";
import { STORE_TABS, storeAppTabs } from "@/lib/pwa/store-tabs";
import { storeAppAllows, STORE_APPS } from "@/lib/pwa/store-apps";
import type { Permission } from "@/lib/auth/permissions";

const can =
  (...ps: Permission[]) =>
  (p: Permission) =>
    ps.includes(p);

describe("barre du bas des applications des stores (v0.365)", () => {
  it("Pointeuse : écrans du module selon les droits, au plus 4", () => {
    expect(
      storeAppTabs("pointeuse", can("clock.view", "clock.manage", "team.view", "self.view", "clock.kiosk"), true),
    ).toEqual(["/pointeuse", "/pointeuse/semaine", "/pointeuse/emargement", "/moi/pointer"]);
    // Accès « Pointeuse » seul (AP-08, v0.591) : la borne et les présents du jour, pas les heures de l'équipe.
    expect(storeAppTabs("pointeuse", can("clock.view", "clock.kiosk"), false)).toEqual([
      "/pointeuse",
      "/pointeuse/borne",
    ]);
  });
  it("sans droit : rien de propre (retour à la barre filtrée) ; COMMANDE garde sa barre Achats", () => {
    expect(storeAppTabs("marketing", can(), false)).toBeNull();
    expect(storeAppTabs("commande", can("purchases.view"), false)).toBeNull();
    expect(storeAppTabs("planning", can("self.view"), true)).toEqual(["/moi"]);
  });
  it("chaque onglet reste dans son application", () => {
    for (const [code, tabs] of Object.entries(STORE_TABS)) {
      const app = STORE_APPS.find((a) => a.code === code)!;
      for (const t of tabs) expect(storeAppAllows(app, t.href), `${code} ${t.href}`).toBe(true);
    }
  });
});
