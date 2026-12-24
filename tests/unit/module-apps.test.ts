import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MODULE_APPS, moduleAppMetadata, moduleIcon, moduleManifest } from "@/lib/pwa/module-apps";
import { isCentralPurchasingPath } from "@/lib/purchasing/central";
import { loginUrlFor, safeReturnPath } from "@/lib/auth/return-path";

const root = path.resolve(__dirname, "../..");

describe("Une application installable par module", () => {
  it("chaque module a un identifiant distinct de l'application générale et une page de départ dans son module", () => {
    const general = JSON.parse(readFileSync(path.join(root, "public/manifest.webmanifest"), "utf8"));
    const ids = MODULE_APPS.map((a) => moduleManifest(a).id);
    expect(new Set([...ids, general.id]).size).toBe(ids.length + 1);
    for (const app of MODULE_APPS) {
      const m = moduleManifest(app);
      expect(m.start_url === `/${app.code}` || m.start_url.startsWith(`/${app.code}/`)).toBe(true);
      // Page de départ ouverte à tous les comptes du module (v0.297 : /achats, réservé à l'administration, donnait 404).
      expect(isCentralPurchasingPath(m.start_url), app.code).toBe(false);
      expect(m.display).toBe("standalone");
      expect(m.short_name.length).toBeLessThanOrEqual(12);
      expect(m.icons.some((i) => i.purpose === "maskable")).toBe(true);
    }
  });

  it("toutes les icônes existent (générées par scripts/generate-module-icons.mjs)", () => {
    for (const app of MODULE_APPS) {
      for (const kind of ["192", "512", "maskable-512", "apple"] as const) {
        expect(existsSync(path.join(root, "public", moduleIcon(app.code, kind))), `${app.code} ${kind}`).toBe(true);
      }
    }
  });

  it("le script de génération et la liste des modules ont les mêmes couleurs", () => {
    const script = readFileSync(path.join(root, "scripts/generate-module-icons.mjs"), "utf8");
    for (const app of MODULE_APPS)
      expect(script).toContain(`{ code: "${app.code}", color: "${app.color}", soft: "${app.soft}" }`);
  });

  it("la page du module annonce son manifeste et son nom sous l'icône", () => {
    const meta = moduleAppMetadata("haccp");
    expect(meta.manifest).toBe("/api/pwa/haccp");
    expect(meta.appleWebApp).toMatchObject({ capable: true, title: "HACCP" });
  });

  it("chaque module branche ses métadonnées dans sa mise en page", () => {
    for (const app of MODULE_APPS) {
      // « Mon planning » (application salarié) vit hors de l'application générale, sans menu.
      const dir = app.code === "mon-planning" ? `src/app/${app.code}` : `src/app/(app)/${app.code}`;
      const layout = readFileSync(path.join(root, dir, "layout.tsx"), "utf8");
      expect(layout).toContain(`moduleAppMetadata("${app.code}")`);
    }
  });
});

describe("Retour à la page demandée après connexion", () => {
  it("accepte un chemin interne simple", () => {
    expect(safeReturnPath("/haccp")).toBe("/haccp");
    expect(safeReturnPath("/achats/commandes")).toBe("/achats/commandes");
    expect(loginUrlFor("/haccp")).toBe("/login?suite=%2Fhaccp");
  });

  it("refuse toute autre adresse, l'accueil et les pages de connexion", () => {
    for (const bad of [
      "//exemple.com",
      "/\\exemple.com",
      "https://exemple.com",
      "/haccp/../x",
      "/",
      "",
      "/login",
      "/login/verification",
      "/tablette",
      "/api/pwa/haccp",
      "/a?b=c",
      "/a b",
      null,
      42,
      `/${"a".repeat(250)}`,
    ]) {
      expect(safeReturnPath(bad), String(bad)).toBeNull();
    }
    expect(loginUrlFor("/")).toBe("/login");
  });
});

describe("Un appairage par module sur le même téléphone (v0.253)", () => {
  it("essaie la borne, puis HACCP, puis Achats, puis l'ancien témoin, sans doublon", async () => {
    const { tabletTokenOrder, isTabletRoot } = await import("@/lib/services/account/tablets");
    expect(
      tabletTokenOrder(
        [
          { mode: "achats", token: "A" },
          { mode: "haccp", token: "H" },
          { mode: "pointeuse", token: null },
        ],
        "A",
      ),
    ).toEqual(["H", "A"]);
    expect(tabletTokenOrder([{ mode: "pointeuse", token: "P" }], "OLD")).toEqual(["P", "OLD"]);
    expect(tabletTokenOrder([], null)).toEqual([]);
    expect(isTabletRoot("/tablette")).toBe(true);
    expect(isTabletRoot("/tablette/x")).toBe(false);
  });
});

describe("Applis séparées sur un téléphone appairé (v0.267)", () => {
  it("rattache une page à son application de module", async () => {
    const { moduleAppForPath } = await import("@/lib/pwa/module-apps");
    expect(moduleAppForPath("/haccp/releves")?.code).toBe("haccp");
    expect(moduleAppForPath("/mon-planning")?.code).toBe("mon-planning");
    expect(moduleAppForPath("/planning")?.code).toBe("planning");
    expect(moduleAppForPath("/achats")?.code).toBe("achats");
    expect(moduleAppForPath("/achats/catalogue")?.code).toBe("achats");
    expect(moduleAppForPath("/achatsx")).toBeNull();
    expect(moduleAppForPath("/equipe")).toBeNull();
  });
  it("distingue les pages du module de l'appareil de celles d'un autre module", async () => {
    const { tabletOwnsPath } = await import("@/lib/services/account/tablets");
    expect(tabletOwnsPath("haccp", "/haccp/appareils")).toBe(true);
    expect(tabletOwnsPath("haccp", "/mon-planning")).toBe(false);
    expect(tabletOwnsPath("achats", "/stocks")).toBe(true);
    expect(tabletOwnsPath("achats", "/haccp")).toBe(false);
    expect(tabletOwnsPath("pointeuse", "/pointeuse")).toBe(true);
  });
  it("la barre du téléphone a la couleur de l'en-tête, pas l'ivoire de l'ancien design (appli Planning, tour 36)", () => {
    const m = moduleManifest(MODULE_APPS[0]!);
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toContain(`--bg: ${m.theme_color};`);
    expect(m.background_color).toBe(m.theme_color);
    const general = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8"));
    expect([general.theme_color, general.background_color]).toEqual([m.theme_color, m.theme_color]);
  });
});
