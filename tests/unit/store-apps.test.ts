import { describe, expect, it } from "vitest";
import {
  STORE_APPS,
  STORE_COMMON_PATHS,
  storeAppAllows,
  storeAppDesktopOnly,
  storeAppElsewhere,
  storeAppFromUserAgent,
  storeAppPairingMode,
  avecPageDemandee,
  pageDuSite,
  storeAppOwns,
  storeAppRedirect,
  storeAppVersion,
  storeAppOutdated,
  olderVersion,
} from "@/lib/pwa/store-apps";
import { codeFromQr } from "@/app/tablette/qr-code";
import { pairingModeMismatch } from "@/lib/services/account/tablets";
import { rememberedEstablishment } from "@/lib/web/establishment-choice";
import { isCentralPurchasingPath } from "@/lib/purchasing/central";
import { PACKS } from "@/lib/modules/packs";
import { MODULES } from "@/lib/modules/registry";

const app = (code: string) => STORE_APPS.find((a) => a.code === code)!;

describe("Applications des stores (v0.333)", () => {
  it("cinq applications aux noms demandés, identifiants distincts et définitifs", () => {
    expect(STORE_APPS.map((a) => a.storeName)).toEqual([
      "ALTAIR - HACCP",
      "ALTAIR - PLANNING",
      "ALTAIR - MARKETING",
      "ALTAIR - POINTEUSE",
      "ALTAIR - COMMANDE",
    ]);
    expect(new Set(STORE_APPS.map((a) => a.bundleId)).size).toBe(5);
    for (const a of STORE_APPS) {
      expect(a.bundleId).toMatch(/^fr\.ajm\.altair\.[a-z]+$/);
      expect(a.shortName.length).toBeLessThanOrEqual(12);
      expect(a.camera.length).toBeGreaterThan(20);
      // Page de départ dans le module, ouverte aux restaurants (jamais la centrale d'achat).
      expect(storeAppAllows(a, a.startUrl)).toBe(true);
      expect(isCentralPurchasingPath(a.startUrl)).toBe(false);
      expect(STORE_COMMON_PATHS.includes(a.startUrl)).toBe(false);
    }
  });

  it("reconnaît l'application par son user-agent", () => {
    expect(storeAppFromUserAgent("Mozilla/5.0 (iPhone) AppleWebKit Mobile/15E148 AltairApp/haccp")?.code).toBe("haccp");
    expect(
      storeAppFromUserAgent("Mozilla/5.0 (Linux; Android 15) Chrome/131 Mobile Safari/537.36 AltairApp/commande")?.code,
    ).toBe("commande");
    expect(storeAppFromUserAgent("Mozilla/5.0 Chrome/131")).toBeNull();
    expect(storeAppFromUserAgent("AltairApp/inconnue")).toBeNull();
    expect(storeAppFromUserAgent(null)).toBeNull();
  });

  it("IA.LTAIR s'ouvre dans chaque application ; la page d'un autre module part dans le navigateur", () => {
    for (const a of STORE_APPS) {
      expect(storeAppRedirect(a, "/ialtair"), a.code).toBeNull();
      expect(storeAppElsewhere(a, "/finance"), a.code).toBe(true);
      expect(storeAppElsewhere(a, a.startUrl), a.code).toBe(false);
      expect(storeAppElsewhere(a, "/ialtair?c=1"), a.code).toBe(false);
    }
    // Site officiel, page gardée pour l'ordinateur (elle donne son adresse), site ouvert sans application : inchangés.
    expect(storeAppElsewhere(app("haccp"), "https://www.service-public.fr")).toBe(false);
    expect(storeAppElsewhere(app("marketing"), "/clients")).toBe(false);
    expect(storeAppElsewhere(null, "/finance")).toBe(false);
  });

  it("chaque application reste dans son module : les modules ne se mélangent pas", () => {
    const haccp = app("haccp"),
      commande = app("commande"),
      planning = app("planning"),
      pointeuse = app("pointeuse");
    expect(storeAppRedirect(haccp, "/haccp/releves")).toBeNull();
    expect(storeAppRedirect(haccp, "/planning")).toBe("/hors-application");
    expect(storeAppRedirect(haccp, "/")).toBe("/haccp");
    expect(storeAppRedirect(commande, "/achats/catalogue")).toBeNull();
    expect(storeAppRedirect(commande, "/haccp")).toBe("/hors-application");
    expect(storeAppRedirect(planning, "/pointeuse")).toBe("/hors-application");
    // Tour 227 : le responsable valide les heures depuis PLANNING ; la page reste celle de POINTEUSE (avis, liens).
    expect(storeAppRedirect(planning, "/pointeuse/emargement?d=2026-12-28")).toBeNull();
    expect(storeAppRedirect(planning, "/pointeuse/reglages")).toBe("/hors-application");
    expect(storeAppOwns(planning, "/pointeuse/emargement")).toBe(false);
    expect(storeAppRedirect(planning, "/mon-planning/documents")).toBeNull();
    expect(storeAppRedirect(pointeuse, "/planning")).toBe("/hors-application");
    // Fichiers (logo, icônes) toujours servis.
    expect(storeAppRedirect(haccp, "/brand/altair-logo.svg")).toBeNull();
    expect(storeAppRedirect(haccp, "/_next/static/chunks/app.js")).toBeNull();
    // « /haccpx » n'est pas « /haccp ».
    expect(storeAppAllows(haccp, "/haccpx")).toBe(false);
  });

  it("connexion, compte et page d'explication restent ouverts partout (pas de boucle)", () => {
    for (const a of STORE_APPS) {
      for (const p of [
        "/login",
        "/login?suite=/haccp",
        "/profil",
        "/hors-application",
        "/acces-refuse",
        "/tablette",
        "/confidentialite",
      ])
        expect(storeAppRedirect(a, p), `${a.code} ${p}`).toBeNull();
    }
  });

  it("établissement retenu : seulement parmi ceux accessibles", () => {
    expect(rememberedEstablishment("a", ["a", "b"])).toBe("a");
    expect(rememberedEstablishment("z", ["a", "b"])).toBeNull();
    expect(rememberedEstablishment("all", ["a", "b"])).toBe("all");
    expect(rememberedEstablishment("all", ["a"])).toBeNull();
    expect(rememberedEstablishment(undefined, ["a"])).toBeNull();
  });

  it("photos des produits et des plats servies dans toutes les applications (v0.343)", () => {
    for (const a of STORE_APPS) {
      expect(storeAppRedirect(a, "/produits/photo/tomate"), a.code).toBeNull();
      // Photothèque ALTAIR (bug porteur 19/12, v0.619) : redirigée, la photo devenait l'illustration de secours.
      expect(storeAppRedirect(a, "/produits/phototheque/7d3c2a10-0000-4000-8000-000000000000"), a.code).toBeNull();
      expect(storeAppRedirect(a, "/media/7d3c2a10-0000-4000-8000-000000000000"), a.code).toBeNull();
    }
  });

  it("documents du salarié (fiches de paie, contrats, DPAE) ouverts dans toutes les applications (v0.539, APP-01)", () => {
    for (const a of STORE_APPS)
      expect(storeAppRedirect(a, "/fichiers/7d3c2a10-0000-4000-8000-000000000000"), a.code).toBeNull();
  });

  it("chaque module d'un pack s'ouvre dans l'application du même module (v0.539, MKT-05)", () => {
    // La POINTEUSE a sa propre application : elle n'est pas dans PLANNING.
    const appOf: Record<string, string> = {
      haccp: "haccp",
      rh: "planning",
      achats: "commande",
      marketing: "marketing",
    };
    for (const pack of PACKS) {
      const code = appOf[pack.code];
      const a = code ? app(code) : undefined;
      if (!a) continue;
      for (const slug of pack.modules) {
        if (slug === "pointeuse") continue;
        const href = MODULES.find((m) => m.slug === slug)?.href;
        // v0.684.0 : ou une page gardée pour l'ordinateur, qui ouvre « À faire sur ordinateur » (jamais une impasse).
        if (href)
          expect(storeAppAllows(a, href) || storeAppDesktopOnly(a, href), `${pack.code} ${slug} ${href}`).toBe(true);
      }
    }
  });

  it("appairage par QR code ou code : POINTEUSE, COMMANDE et HACCP seulement (v0.343)", () => {
    expect(storeAppPairingMode(app("pointeuse"))).toBe("pointeuse");
    expect(storeAppPairingMode(app("haccp"))).toBe("haccp");
    expect(storeAppPairingMode(app("commande"))).toBe("achats");
    // PLANNING et MARKETING : compte du salarié seulement.
    expect(storeAppPairingMode(app("planning"))).toBeNull();
    expect(storeAppPairingMode(app("marketing"))).toBeNull();
    expect(storeAppPairingMode(null)).toBeNull();
    expect(pairingModeMismatch("achats")).toContain("ALTAIR - COMMANDE");
    expect(pairingModeMismatch("haccp")).toContain("ALTAIR - HACCP");
    expect(pairingModeMismatch("pointeuse")).toContain("ALTAIR - POINTEUSE");
  });

  it("lit le code d'appairage dans le QR code (lien ou code seul)", () => {
    expect(codeFromQr("https://altair.paris/tablette?code=K7PM-4QXT")).toBe("K7PM-4QXT");
    expect(codeFromQr("https://altair.klencio.fr/tablette?code=k7pm4qxt")).toBe("K7PM-4QXT");
    expect(codeFromQr("K7PM-4QXT")).toBe("K7PM-4QXT");
    expect(codeFromQr("https://exemple.fr/autre?code=K7PM-4QXT")).toBeNull();
    expect(codeFromQr("https://altair.paris/tablette")).toBeNull();
    expect(codeFromQr("K0PM-4QXT")).toBeNull();
    expect(codeFromQr("bonjour")).toBeNull();
  });
});

describe("Version des applications des stores (AP-07, v0.592)", () => {
  const ua = (v?: string) => `Mozilla/5.0 (iPhone) AltairApp/haccp${v ? ` AltairAppVersion/${v}` : ""}`;
  it("lit la version dans l'empreinte, sans casser la lecture du code", () => {
    expect(storeAppVersion(ua("0.592.0"))).toBe("0.592.0");
    expect(storeAppVersion(ua())).toBeNull();
    expect(storeAppFromUserAgent(ua("0.592.0"))?.code).toBe("haccp");
  });
  it("compare les versions chiffre par chiffre", () => {
    expect(olderVersion("0.99.0", "0.592.0")).toBe(true);
    expect(olderVersion("0.592.0", "0.592.0")).toBe(false);
    expect(olderVersion("1.0.0", "0.592.3")).toBe(false);
  });
  it("mise à jour demandée seulement avec une version minimale réglée, jamais dans un navigateur", () => {
    expect(storeAppOutdated(ua(), null)).toBe(false);
    expect(storeAppOutdated(ua(), "0.592.0")).toBe(true);
    expect(storeAppOutdated(ua("0.591.0"), "0.592.0")).toBe(true);
    expect(storeAppOutdated(ua("0.592.0"), "0.592.0")).toBe(false);
    expect(storeAppOutdated("Mozilla/5.0 Safari", "0.592.0")).toBe(false);
  });
  it("droit de position seulement pour les applis qui pointent au téléphone", () => {
    expect(
      STORE_APPS.filter((a) => a.location)
        .map((a) => a.code)
        .sort(),
    ).toEqual(["planning", "pointeuse"]);
  });
});

describe("MARKETING : gestes rapides dans l'appli, le reste sur ordinateur (v0.684.0)", () => {
  const app = STORE_APPS.find((a) => a.code === "marketing")!;
  it("les gestes rapides restent dans l'appli, Groupes compris", () => {
    for (const p of [
      "/marketing-aujourdhui",
      "/marketing-aujourdhui/carte",
      "/groupes",
      "/groupes/0b8c6f1e-1111-4222-8333-944455556666",
      "/reputation",
      "/reputation/0b8c6f1e-1111-4222-8333-944455556666",
      "/reputation/actualites/nouvelle",
      "/instagram/programmer",
      "/facebook/programmer",
      "/xiaohongshu/preparer",
      "/xiaohongshu/publier/0b8c6f1e-1111-4222-8333-944455556666",
      "/reseaux-sociaux/0b8c6f1e-1111-4222-8333-944455556666",
      "/reservations-google",
      "/mes-fichiers",
      "/carte/K7QDM2XP9A",
    ])
      expect([p, storeAppRedirect(app, p)]).toEqual([p, null]);
  });
  it("les pages longues ou compliquées ouvrent « À faire sur ordinateur »", () => {
    for (const p of [
      "/reputation/fiche",
      "/reputation/reponses",
      "/instagram/statistiques",
      "/marketing",
      "/marketing/nouvelle",
      "/clients/fidelite",
      "/whatsapp",
      "/xiaohongshu/automatique",
      "/marketing-aujourdhui/rapport",
      "/administration/connexions",
    ])
      expect(storeAppRedirect(app, p)).toBe(`/sur-ordinateur?page=${encodeURIComponent(p)}`);
    expect(storeAppAllows(app, "/reputation/fiche")).toBe(false);
  });
  it("le site et les autres applis ne changent pas", () => {
    expect(
      storeAppRedirect(
        STORE_APPS.find((a) => a.code === "haccp")!,
        "/reputation/fiche",
      ),
    ).toBe("/hors-application");
    for (const a of STORE_APPS.filter((x) => x.code !== "marketing")) expect(a.desktop ?? []).toEqual([]);
  });
});

describe("page d'un autre module (appli HACCP, tour 35)", () => {
  it("garde la page demandée, pour l'ouvrir dans le navigateur", () => {
    expect(avecPageDemandee("/hors-application", "/administration/fermer")).toBe(
      "/hors-application?page=%2Fadministration%2Ffermer",
    );
    expect(avecPageDemandee("/haccp", "/")).toBe("/haccp");
  });
  it("n'accepte qu'un chemin d'ALTAIR", () => {
    expect(pageDuSite("/menus")).toBe("/menus");
    for (const v of [
      "//pirate.test",
      "https://pirate.test",
      "/\\pirate.test",
      "/a?b=1",
      "/a#b",
      "javascript:1",
      "/",
      ["/a"],
      undefined,
    ])
      expect(pageDuSite(v), String(v)).toBeNull();
  });
});
