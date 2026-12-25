import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { MODULES } from "@/lib/site/catalog";
import { CONSEILS, conseilPath } from "@/lib/site/conseils";
import { GUIDES } from "@/lib/site/guides";
import { fr } from "@/lib/site/typo";
import { ALL_SITE_PATHS } from "@/lib/site/nav";
import sitemap from "@/app/sitemap";

// Conseils pratiques (référencement, 21/12/2026) : des articles sourcés, reliés à un module en service.
describe("site public : conseils pratiques", () => {
  it("chaque article a un titre et une description uniques, lisibles dans un résultat Google", () => {
    const titles = [...CONSEILS.map((c) => c.metaTitle), ...GUIDES.map((g) => g.metaTitle)];
    expect(new Set(titles).size).toBe(titles.length);
    for (const c of CONSEILS) {
      expect(`${c.metaTitle} · ALTAIR`.length, c.metaTitle).toBeLessThanOrEqual(65);
      expect(c.metaDescription.length, c.slug).toBeGreaterThan(80);
      expect(c.metaDescription.length, c.slug).toBeLessThanOrEqual(160);
      expect(c.slug).toMatch(/^[a-z0-9-]+$/);
      expect(MODULES.some((m) => m.slug === c.module)).toBe(true);
      expect(c.sections.length).toBeGreaterThanOrEqual(2);
      expect(c.faq.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("chaque article cite ses sources et la date de leur relecture", () => {
    for (const c of CONSEILS) {
      expect(c.sources.length, c.slug).toBeGreaterThanOrEqual(1);
      expect(c.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (const s of c.sources) if (s.url) expect(s.url).toMatch(/^https:\/\//);
    }
  });

  it("chaque module qui a des règles à expliquer a son article, dont le poisson frais au tableau des températures", () => {
    for (const m of ["haccp", "rh-planning", "achats", "administratif"])
      expect(
        CONSEILS.some((c) => c.module === m),
        m,
      ).toBe(true);
    const rows = CONSEILS[0]!.sections[0]!.table!.rows;
    expect(rows.some(([k, v]) => /pêche frais/.test(k) && v.includes("2"))).toBe(true);
  });

  it("un nombre reste collé à son unité, et une heure à ses minutes", () => {
    expect(fr("au moins 1,5 cm, 11 h 30 et +2 °C")).toBe("au moins 1,5\u00a0cm, 11\u00a0h\u00a030 et +2\u00a0°C");
    expect(fr("3 heures")).toBe("3 heures");
  });

  it("« À lire aussi » reste court au téléphone", () => {
    expect(readFileSync("src/app/decouvrir/conseils/[slug]/page.tsx", "utf8")).toContain(".slice(0, 6)");
  });

  it("chaque article est au plan du site, une seule fois", () => {
    const urls = sitemap().map((e) => e.url);
    for (const c of CONSEILS) {
      expect(ALL_SITE_PATHS.filter((p) => p === conseilPath(c.slug))).toHaveLength(1);
      expect(urls.some((u) => u.endsWith(conseilPath(c.slug)))).toBe(true);
    }
    expect(ALL_SITE_PATHS).toContain("/decouvrir/conseils");
  });

  it("aucun restaurant, aucune promesse de prix", () => {
    const text = readFileSync("src/lib/site/conseils.ts", "utf8");
    // Aucun nom de concurrent : vérifié pour tout le dépôt par tests/unit/depot-public.test.ts.
    expect(text).not.toMatch(/Soleil d'Or|gratuit|sans abonnement/i);
  });
});
