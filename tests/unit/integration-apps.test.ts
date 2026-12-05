import { describe, expect, it } from "vitest";
import { APPS, APP_SECTIONS, appState, initials } from "@/lib/integrations/apps";
import { CONNECTORS } from "@/lib/integrations/registry";
import { BRAND_LOGOS } from "@/lib/integrations/logos";

describe("catalogue de la page Intégrations", () => {
  it("chaque carte pointe vers une fiche du registre (source et date de vérification) et un logo libre ou des initiales", () => {
    for (const a of APPS) {
      const def = CONNECTORS.find((c) => c.provider === a.provider);
      expect(def, a.key).toBeTruthy();
      expect(def!.source.length, a.key).toBeGreaterThan(10);
      expect(def!.checkedOn, a.key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if (a.logo) expect(BRAND_LOGOS[a.logo], a.key).toBeTruthy();
      // Pas de bouton inutilisable : « Connecter » seulement pour une connexion réellement codée.
      if (a.mode === "partner" || a.mode === "choose" || a.mode === "public") expect(a.connectHref, a.key).toBeNull();
    }
    expect(new Set(APPS.map((a) => a.key)).size).toBe(APPS.length);
    for (const s of APP_SECTIONS) expect(APPS.some((a) => a.section === s.code), s.code).toBe(true);
  });

  it("toutes les applications demandées par le cahier des charges V2 §3 ont leur carte", () => {
    const names = APPS.map((a) => a.name).join(" | ");
    for (const n of ["Pennylane", "Cashpad", "Lightspeed", "Zelty", "L'Addition", "Gmail", "WhatsApp", "Google Calendar", "Instagram", "Facebook", "Meta Business", "Google Business Profile",
      "OpenTable", "TheFork", "Zenchef", "Net-entreprises", "URSSAF", "paie", "METRO", "Transgourmet", "Sysco", "Pomona", "Météo", "Thermomètres", "Intelligence artificielle", "touristiques", "Signature", "Drive"])
      expect(names, n).toContain(n);
  });

  it("état : jamais « Connecté » sans succès réel ; une erreur l'emporte", () => {
    const ok = { status: "connected", hasSecret: true, lastError: null };
    const ko = { status: "error", hasSecret: true, lastError: "Jeton refusé" };
    expect(appState("token", [], { connectable: true })).toBe("available");
    expect(appState("partner", [], { connectable: false })).toBe("waiting");
    expect(appState("token", [{ status: "pending_verification", hasSecret: true, lastError: null }], { connectable: true })).toBe("checking");
    expect(appState("token", [ok], { connectable: true })).toBe("connected");
    expect(appState("token", [ok, ko], { connectable: true })).toBe("error");
    expect(appState("token", [{ status: "disabled", hasSecret: false, lastError: null }], { connectable: true })).toBe("available");
    expect(appState("token", [{ status: "connected", hasSecret: false, lastError: null }], { connectable: true })).toBe("available");
    expect(appState("public", [], { connectable: false, publicOk: true })).toBe("active");
    expect(appState("public", [], { connectable: false, publicOk: false })).toBe("error");
    expect(appState("public", [], { connectable: false, publicOk: null })).toBe("pending");
  });

  it("initiales des applications sans logo libre", () => {
    expect(initials("L'Addition")).toBe("LA");
    expect(initials("Net-entreprises")).toBe("NE");
    expect(initials("Pennylane")).toBe("PE");
    expect(initials("URSSAF (DPAE)")).toBe("UR");
  });
});
