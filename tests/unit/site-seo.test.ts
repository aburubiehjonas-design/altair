import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { MODULES } from "@/lib/site/catalog";
import { GUIDES, guidePath } from "@/lib/site/guides";
import { ALL_SITE_PATHS, GUIDE_LINKS } from "@/lib/site/nav";
import { breadcrumb, faqPage, siteGraph } from "@/lib/site/schema";
import robots, { ROBOTS_ALLOW } from "@/app/robots";
import sitemap from "@/app/sitemap";

// Référencement du site public (v0.341).
describe("site public : référencement", () => {
  it("le menu léger des solutions correspond exactement aux pages de contenu", () => {
    expect(GUIDE_LINKS.map((l) => l.href)).toEqual(GUIDES.map((g) => guidePath(g.slug)));
    expect(GUIDE_LINKS.map((l) => l.label)).toEqual(GUIDES.map((g) => g.label));
  });

  it("chaque page a un titre et une description uniques, de longueur lisible dans Google", () => {
    const titles = [...GUIDES.map((g) => g.metaTitle), ...MODULES.map((m) => m.seoTitle)];
    expect(new Set(titles).size).toBe(titles.length);
    for (const t of titles) expect(t.length, t).toBeLessThanOrEqual(85);
    for (const g of GUIDES) {
      expect(g.metaDescription.length, g.slug).toBeGreaterThan(80);
      expect(g.metaDescription.length, g.slug).toBeLessThanOrEqual(230);
      expect(g.slug).toMatch(/^[a-z0-9-]+$/);
      expect(MODULES.some((m) => m.slug === g.module)).toBe(true);
      expect(g.sections.length).toBeGreaterThanOrEqual(2);
      expect(g.faq.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("le plan du site liste chaque page publique une seule fois, solutions comprises", () => {
    const urls = sitemap().map((e) => e.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls.length).toBe(ALL_SITE_PATHS.length);
    for (const g of GUIDES) expect(urls.some((u) => u.endsWith(guidePath(g.slug)))).toBe(true);
  });

  it("robots ouvre le site public et llms.txt, ferme l'application", () => {
    // SITE-14 : adresse publique forcée (un poste de développement a souvent APP_URL=http://localhost:3000).
    vi.stubEnv("APP_URL", "https://altair.paris");
    const r = robots();
    vi.unstubAllEnvs();
    expect(ROBOTS_ALLOW).toContain("/llms.txt");
    expect(ROBOTS_ALLOW).toContain("/decouvrir");
    expect(JSON.stringify(r.rules)).toContain('"disallow":["/"]');
    expect(String(r.sitemap)).toMatch(/^https:\/\/.+\/sitemap\.xml$/);
  });

  it("les données structurées ne publient ni note, ni avis, ni nombre d'utilisateurs", () => {
    const json = JSON.stringify([
      siteGraph(),
      breadcrumb([{ name: "x", path: "/decouvrir/faq" }]),
      faqPage(GUIDES[0]!.faq),
    ]);
    expect(json).not.toMatch(/aggregateRating|"review"|userInteractionCount|ratingValue/);
    // v0.678 : ni prix ni gratuité annoncés aux moteurs (demande du porteur du 20/12).
    expect(json).not.toMatch(/"price"|isAccessibleForFree/);
    expect(json).toContain('"foundingDate":"2021"');
  });

  it("aucune page solution ne cite de restaurant réel ni de chiffre d'utilisateurs", () => {
    const text = readFileSync("src/lib/site/guides.ts", "utf8");
    expect(text).not.toMatch(/Soleil d'Or|\d+\s*(restaurants|membres|utilisateurs|clients)\b/i);
  });

  it("aucune page publique n'hérite du lien canonique de l'accueil", () => {
    expect(readFileSync("src/app/decouvrir/layout.tsx", "utf8")).not.toMatch(/alternates:\s*\{\s*canonical/);
  });
});
