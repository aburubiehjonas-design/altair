import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Offre payante masquée (demande du porteur du 28/12/2026) : état réel du site en ligne, sans la variable des tests. */
describe("offre payante masquée", () => {
  beforeEach(() => {
    vi.stubEnv("ALTAIR_OFFRE_PAYANTE", "");
    vi.resetModules();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("interrupteur fermé : la remise en vente est un choix du porteur", async () => {
    expect((await import("@/lib/billing/switch")).offerShown()).toBe(false);
  });
  it("site : la page Tarifs sort du plan du site, du résumé pour assistants et des questions", async () => {
    expect((await import("@/lib/site/nav")).ALL_SITE_PATHS).not.toContain("/decouvrir/tarifs");
    const text = await (await import("@/app/llms.txt/route")).GET().text();
    expect(text).not.toMatch(/249|tarifs|période gratuite|essai gratuit|abonne[rz]/i);
  });
  it("aide : aucun guide ne parle de l'abonnement à ALTAIR", async () => {
    const { HELP_GUIDES, missingAnswer } = await import("@/lib/help");
    expect(HELP_GUIDES.filter((g) => g.href === "/administration/abonnement")).toEqual([]);
    expect(HELP_GUIDES.length).toBeGreaterThan(100);
    for (const q of ["combien coûte altair", "abonnement altair", "altair est gratuit ou payant", "ma facture altair"])
      expect(missingAnswer(q), q).toMatch(/ne facture rien aujourd'hui/);
  });
  it("réglages des notifications : aucun sujet ne parle de l'abonnement à ALTAIR (C16-356)", async () => {
    const { CATEGORIES } = await import("@/lib/notify/catalog");
    for (const c of CATEGORIES) expect(`${c.label} ${c.description}`, c.code).not.toMatch(/abonne|virement/i);
  });
  it("réglages de notifications et aperçu partagé de l'inscription : ni abonnement, ni carte bancaire (C11-179)", async () => {
    const { CATEGORIES } = await import("@/lib/notify/catalog");
    expect(CATEGORIES.map((t) => t.description).join(" ")).not.toMatch(/votre abonnement/i);
    const page = readFileSync("src/app/inscription/page.tsx", "utf8");
    expect(page.slice(0, page.indexOf("export default"))).not.toMatch(/carte bancaire|gratuit/i);
  });
  it("notifications et aide des réglages : aucun titre ne parle d'un abonnement à ALTAIR (C07-196)", async () => {
    const catalog = await import("@/lib/notify/catalog");
    const text = JSON.stringify(catalog);
    expect(text).toContain("Tests et messages d'ALTAIR");
    expect(text).not.toMatch(/votre abonnement|s'abonne\b/);
    const { themesOf } = await import("@/lib/help/themes");
    const { HELP_GUIDES } = await import("@/lib/help");
    const titles = themesOf("reglages", HELP_GUIDES).map((t) => t.title);
    expect(titles).toContain("Mes restaurants");
  });
  it("chaque page d'abonnement est fermée, même par son adresse", () => {
    const pages = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? pages(join(dir, e.name)) : e.name === "page.tsx" ? [join(dir, e.name)] : [],
      );
    const all = ["administration/abonnement", "plateforme/abonnements"].flatMap((d) => pages(join("src/app/(app)", d)));
    expect(all.length).toBeGreaterThan(5);
    for (const f of all) expect(readFileSync(f, "utf8"), f).toMatch(/if \(!offerShown\(\)[^\n]*notFound\(\)/);
    expect(existsSync("src/app/cgu/article-prix.tsx")).toBe(true);
  });
});
