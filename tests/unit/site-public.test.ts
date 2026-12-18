import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APPS, COMING_SOON, FAQ, MODULES, ROLES, SECURITY, moduleBySlug } from "@/lib/site/catalog";
import { CATEGORIES, PRICES_CHECKED, lowestRef, pricedRefs } from "@/lib/site/competitors";
import { ALL_SITE_PATHS } from "@/lib/site/nav";
import { computeSavings, formatEuros, lineMonthly } from "@/lib/site/savings";
import { PACKS } from "@/lib/modules/packs";

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const SITE_FILES = [...walk("src/app/decouvrir"), ...walk("src/components/site"), ...walk("src/lib/site")];
const SITE_TEXT = SITE_FILES.map((f) => readFileSync(f, "utf8")).join("\n");

// Site public (v0.310) : règles posées par le porteur le 10/12/2026.
describe("site public : calculateur d'économies", () => {
  it("additionne des centimes entiers, selon la base de facturation", () => {
    expect(lineMonthly({ category: "planning", cents: 6800, unit: "site" }, 3, 40)).toBe(20400);
    expect(lineMonthly({ category: "pointeuse", cents: 200, unit: "employee" }, 3, 40)).toBe(8000);
    expect(lineMonthly({ category: "avis", cents: 1200, unit: "account" }, 3, 40)).toBe(1200);
    const r = computeSavings({
      restaurants: 1,
      employees: 10,
      lines: [
        { category: "haccp", cents: 1999, unit: "site" },
        { category: "pointeuse", cents: 200, unit: "employee" },
      ],
    });
    expect(r.monthlyCents).toBe(3999);
    expect(r.yearlyCents).toBe(47988);
    expect(r.fiveYearsCents).toBe(239940);
    expect(r.tenYearsCents).toBe(479880);
    expect(r.altairCents).toBe(0);
    expect(Number.isInteger(r.tenYearsCents)).toBe(true);
  });
  it("ne compte jamais deux fois le même besoin et borne les saisies", () => {
    const r = computeSavings({
      restaurants: -4,
      employees: Number.NaN,
      lines: [
        { category: "haccp", cents: 1999, unit: "site" },
        { category: "haccp", cents: 5500, unit: "site" },
      ],
    });
    expect(r.lines).toHaveLength(1);
    expect(r.monthlyCents).toBe(1999);
  });
  it("écrit les montants à la française sans flottant", () => {
    expect(formatEuros(1999)).toBe("19,99\u00a0€");
    expect(formatEuros(249588)).toBe("2\u202f495,88\u00a0€");
    expect(formatEuros(6800)).toBe("68\u00a0€");
  });
});

describe("site public : prix des logiciels du marché", () => {
  it("chaque prix a une source, des conditions et une date de relevé ; « sur devis » n'est jamais chiffré", () => {
    expect(PRICES_CHECKED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const c of CATEGORIES) {
      expect(pricedRefs(c).length).toBeGreaterThan(0);
      expect(c.covered.length).toBeGreaterThan(20);
      expect(c.notCovered.length).toBeGreaterThan(10);
      expect(moduleBySlug(c.moduleSlug)).toBeDefined();
      for (const r of c.refs) {
        expect(r.source).toMatch(/^https:\/\//);
        expect(r.conditions.length).toBeGreaterThan(5);
        if (r.cents !== null) {
          expect(Number.isInteger(r.cents)).toBe(true);
          expect(r.cents).toBeGreaterThan(0);
        }
      }
      // Audit ChatGPT WEB-09 : référence par défaut = prix publié par l'éditeur, quand il y en a un.
      const own = pricedRefs(c).filter((r) => !r.secondary);
      expect(lowestRef(c).cents).toBe(Math.min(...(own.length ? own : pricedRefs(c)).map((r) => r.cents)));
    }
  });
});

describe("site public : contenu", () => {
  it("ne présente comme disponibles que les modules en service (packs) et l'administration", () => {
    const packLabels = PACKS.map((p) => p.label);
    for (const m of MODULES.filter((x) => x.slug !== "multi-etablissements")) expect(packLabels).toContain(m.name);
    const live = MODULES.map((m) => m.name);
    for (const c of COMING_SOON) expect(live).not.toContain(c.name);
  });
  it("chaque capture, icône d'application et page citée existe", () => {
    for (const m of MODULES)
      for (const s of [m.shots.desktop, m.shots.phone, ...(m.shots.tablet ? [m.shots.tablet] : []), ...m.shots.extra]) {
        expect(existsSync(join("public", s.src)), s.src).toBe(true);
        expect(s.alt.length).toBeGreaterThan(10);
      }
    for (const a of APPS) expect(existsSync(join("public", a.icon)), a.icon).toBe(true);
    for (const p of ALL_SITE_PATHS) {
      const dir = p.includes("/modules/")
        ? "src/app/decouvrir/modules/[slug]"
        : p.includes("/solutions/")
          ? "src/app/decouvrir/solutions/[slug]"
          : p.includes("/alternatives/")
            ? "src/app/decouvrir/alternatives/[slug]"
            : join("src/app", p);
      expect(existsSync(join(dir, "page.tsx")), p).toBe(true);
    }
  });
  it("aucun lien interne du site ne pointe vers une page absente", () => {
    const known = new Set([...ALL_SITE_PATHS, "/login", "/inscription", "/cgu", "/confidentialite"]);
    const hrefs = [...SITE_TEXT.matchAll(/href="(\/[^"#]*)"/g)].map((m) => m[1]!);
    expect(hrefs.length).toBeGreaterThan(10);
    for (const h of hrefs) expect(known.has(h) || existsSync(join("public", h)), h).toBe(true);
  });
  it("les métiers renvoient à des modules en service", () => {
    expect(ROLES.length).toBe(16);
    for (const r of ROLES) for (const d of r.day) expect(moduleBySlug(d.module)).toBeDefined();
    expect(FAQ.length).toBeGreaterThan(8);
    expect(SECURITY.length).toBeGreaterThan(6);
  });
  it("respecte les décisions du porteur : ni restaurant pilote, ni double authentification, ni nombre de membres, ni thème sombre", () => {
    expect(SITE_TEXT).not.toMatch(/Soleil d.Or/i);
    expect(SITE_TEXT).not.toMatch(/double authentification|2FA/i);
    expect(SITE_TEXT).not.toMatch(/\bdark:/);
    expect(SITE_TEXT).not.toMatch(/\d+\s+(restaurants|membres|établissements) (nous font confiance|utilisent)/i);
    expect(SITE_TEXT).not.toMatch(/certifié|ISO 27001|SOC ?2/i);
  });
  it("le site public est ouvert aux moteurs de recherche, l'application ne l'est pas", () => {
    expect(readFileSync("src/app/decouvrir/layout.tsx", "utf8")).toContain("robots: { index: true, follow: true }");
    expect(readFileSync("src/app/layout.tsx", "utf8")).toContain("robots: { index: false, follow: false }");
    expect(readFileSync("src/app/robots.ts", "utf8")).toContain('disallow: ["/"]');
    // v0.316 : le plan du site et les fichiers d'affichage doivent rester lisibles par Google malgré « Disallow: / ».
    for (const path of ['"/sitemap.xml"', '"/_next/static/"'])
      expect(readFileSync("src/app/robots.ts", "utf8")).toContain(path);
    expect(readFileSync("src/app/decouvrir/layout.tsx", "utf8")).toContain(
      'verification: { google: "Olm8kMPRwORjKMYzd2WNXpEaLp2RrclNl-7MdP4WDTQ" }',
    );
  });
});

describe("Adresse publique du site (v0.314)", () => {
  it("retombe sur l'adresse connue quand APP_URL est vide ou invalide", async () => {
    const { siteUrl } = await import("@/lib/site/url");
    const before = process.env.APP_URL;
    try {
      for (const bad of ["", "  ", "altair.klencio.fr", "javascript:alert(1)"]) {
        process.env.APP_URL = bad;
        expect(siteUrl()).toBe("https://altair.paris");
        expect(() => new URL(siteUrl())).not.toThrow();
      }
      process.env.APP_URL = "https://exemple.test/";
      expect(siteUrl()).toBe("https://exemple.test");
      delete process.env.APP_URL;
      expect(siteUrl()).toBe("https://altair.paris");
    } finally {
      if (before === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = before;
    }
  });
});

describe("Accueil avec une session périmée (v0.317)", () => {
  it("« / » mène au site public et la connexion offre un retour au site", () => {
    const session = readFileSync("src/lib/auth/session.ts", "utf8");
    expect(session).toContain('export const STALE_HOME = "/decouvrir"');
    expect(session).toContain('if (!t && path === "/") redirect(STALE_HOME);');
    expect(readFileSync("src/app/login/page.tsx", "utf8")).toContain('href="/decouvrir"');
  });
});

describe("Situations de terrain HACCP (v0.320)", () => {
  it("quatre blocs, sans promesse non tenue", () => {
    const m = moduleBySlug("haccp")!.moments!;
    expect(m).toHaveLength(4);
    const all = m.map((x) => `${x.title} ${x.text}`).join(" ");
    // Le hors-ligne n'existe que pour la tournée des températures : jamais présenté comme général.
    expect(all).not.toMatch(/hors connexion|hors ligne/i);
    expect(all).toContain("tournée des températures");
    expect(all).not.toMatch(/fiches? techniques?/i);
    expect(existsSync("src/lib/haccp/offline-queue.ts")).toBe(true);
    expect(existsSync("src/app/(app)/haccp/dossier/pdf/route.ts")).toBe(true);
    expect(existsSync("src/app/(app)/haccp/historique/export/route.ts")).toBe(true);
  });
});

describe("Chargement du site public (v0.324)", () => {
  it("aucun lien du site ne précharge d'office, les images sont mises en cache", () => {
    const walk = (d: string): string[] =>
      readdirSync(d).flatMap((f) => {
        const p = join(d, f);
        return statSync(p).isDirectory() ? walk(p) : [p];
      });
    const files = [...walk("src/components/site"), ...walk("src/app/decouvrir")].filter(
      (f) => f.endsWith(".tsx") && !f.endsWith("site/link.tsx"),
    );
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toContain('from "next/link"');
    expect(readFileSync("src/components/site/link.tsx", "utf8")).toContain("prefetch={false}");
    expect(readFileSync("next.config.ts", "utf8")).toContain('source: "/site/:path*"');
  });
});

describe("Passage sur altair.paris (v0.342)", () => {
  const base = {
    method: "GET",
    host: "altair.klencio.fr",
    pathAndQuery: "/decouvrir/tarifs?x=1",
    isStoreApp: false,
    hasSession: false,
  };

  it("renvoie un visiteur de navigateur sans session de l'ancienne adresse vers altair.paris, chemin compris", async () => {
    const { legacyRedirect } = await import("@/lib/site/url");
    expect(legacyRedirect(base, "https://altair.paris")).toBe("https://altair.paris/decouvrir/tarifs?x=1");
    expect(
      legacyRedirect(
        { ...base, method: "HEAD", host: "ALTAIR.klencio.fr:443", pathAndQuery: "/" },
        "https://altair.paris",
      ),
    ).toBe("https://altair.paris/");
  });

  it("laisse sur place les applications des stores, les comptes connectés, les tablettes appairées et les envois de formulaire", async () => {
    const { legacyRedirect } = await import("@/lib/site/url");
    expect(legacyRedirect({ ...base, isStoreApp: true }, "https://altair.paris")).toBeNull();
    expect(legacyRedirect({ ...base, hasSession: true }, "https://altair.paris")).toBeNull();
    expect(legacyRedirect({ ...base, method: "POST" }, "https://altair.paris")).toBeNull();
  });

  it("ne fait rien sur la nouvelle adresse, ni tant que l'adresse officielle est encore l'ancienne", async () => {
    const { legacyRedirect } = await import("@/lib/site/url");
    expect(legacyRedirect({ ...base, host: "altair.paris" }, "https://altair.paris")).toBeNull();
    expect(legacyRedirect({ ...base, host: null }, "https://altair.paris")).toBeNull();
    expect(legacyRedirect(base, "https://altair.klencio.fr")).toBeNull();
  });

  it("le proxy applique la redirection permanente et reconnaît les applications des stores", () => {
    const src = readFileSync("src/proxy.ts", "utf8");
    expect(src).toContain("legacyRedirect(");
    expect(src).toContain("NextResponse.redirect(moved, 301)");
    expect(src).toContain("AltairApp");
  });
});

// Audit 60 métiers A-04 (v0.551) : les seuils de blocage ne sont jamais publiés (SECURITY.md §1).
describe("site public : seuils de connexion non publiés", () => {
  it("aucun chiffre ni durée dans le bloc mots de passe", () => {
    const bloc = SECURITY.find((s) => s.icon === "KeyRound");
    expect(bloc).toBeDefined();
    expect(bloc!.text.replace("argon2id", "")).not.toMatch(/\d|cinq|quinze|minute/i);
  });
  it("aucune page du site ne cite le nombre d'erreurs ou la durée de blocage", () => {
    expect(SITE_TEXT).not.toMatch(/(cinq|5) erreurs|verrouill\S* (quinze|15) minutes/i);
  });
});

// Audit du site vitrine du 18/12/2026 (v0.585) : le site ne dit que ce qui est vrai dans l'application et sur le serveur.
describe("site public : promesses vérifiées (audit SV, v0.585)", () => {
  it("SV-01 : chaque pack ouvert aux membres a sa page, et le site ne dit plus que la Finance arrive « bientôt »", () => {
    for (const p of PACKS)
      expect(
        MODULES.map((m) => m.name),
        p.label,
      ).toContain(p.label);
    expect(SITE_TEXT).not.toMatch(/en attendant le module Finance|arrivent avec le module Finance/);
    expect(readFileSync("src/app/inscription/signup-form.tsx", "utf8")).toContain("Marketing, Finance)");
  });
  it("SV-02 : la durée de conservation des sauvegardes annoncée est celle du script du serveur", () => {
    const backup = readFileSync("deploy/backup.sh", "utf8");
    const days = Number(/-name 'altair-\*-daily\.dump' -mtime \+(\d+) -delete/.exec(backup)?.[1]) + 1;
    expect(days).toBe(7);
    const text = SECURITY.find((s) => /sauvegard/i.test(s.title))!.text;
    expect(text).toContain("sept derniers jours");
  });
  it("SV-04 : les CGU disent gratuit, sans option payante annoncée", () => {
    const cgu = readFileSync("src/app/cgu/page.tsx", "utf8");
    expect(cgu).not.toMatch(/option payante appara/);
    expect(cgu).toContain("ALTAIR est gratuit : aucun abonnement, aucune option payante");
  });
  it("SV-06 : la politique de confidentialité nomme les cartes de fidélité Wallet", () => {
    const privacy = readFileSync("src/app/confidentialite/page.tsx", "utf8");
    expect(privacy).toContain("Google Wallet");
    expect(privacy).toContain("Apple Wallet");
  });
});

describe("site public : vitesse et finitions (audit SV, v0.586)", () => {
  it("chaque capture a ses variantes réduites et, sur ordinateur, son image de partage JPEG (SV-07, SV-22)", async () => {
    const { SHOT_WIDTHS, shotSrcSet } = await import("@/lib/site/shots");
    const shots = readdirSync("public/site").filter((f) => /-(d|t|m)\.webp$/.test(f));
    expect(shots.length).toBeGreaterThan(10);
    for (const f of shots) {
      const [, base, kind] = /^(.+)-(d|t|m)\.webp$/.exec(f)!;
      for (const w of SHOT_WIDTHS[kind as keyof typeof SHOT_WIDTHS]) {
        expect(existsSync(`public/site/${base}-${kind}-${w}.webp`), `${base}-${kind}-${w}.webp`).toBe(true);
      }
      if (kind === "d") expect(existsSync(`public/site/${base}-og.jpg`), `${base}-og.jpg`).toBe(true);
      expect(shotSrcSet(`/site/${f}`)).toContain(`/site/${f} `);
    }
  });

  it("titres et descriptions tiennent dans un résultat Google (SV-13)", async () => {
    const { GUIDES } = await import("@/lib/site/guides");
    const { ALTERNATIVES } = await import("@/lib/site/alternatives");
    const items = [
      ...MODULES.map((m) => [m.seoTitle, m.seoDescription] as const),
      ...GUIDES.map((g) => [g.metaTitle, g.metaDescription] as const),
      ...ALTERNATIVES.map((a) => [a.metaTitle, a.metaDescription] as const),
    ];
    for (const [title, description] of items) {
      expect(`${title} · ALTAIR`.length, title).toBeLessThanOrEqual(65);
      expect(description.length, description).toBeLessThanOrEqual(160);
    }
  });
});

describe("site public : mentions légales complètes (audit SV-09)", () => {
  it("numéro de TVA d'AJM cohérent avec son SIREN, contact non personnel", async () => {
    const { EDITOR } = await import("@/lib/site/legal");
    const siren = Number(EDITOR.registration!.replace(/\D/g, "").slice(0, 9));
    expect(EDITOR.vatNumber).toBe(`FR${String((12 + 3 * (siren % 97)) % 97).padStart(2, "0")}${siren}`);
    expect(EDITOR.email).not.toMatch(/gmail/);
    expect(readFileSync("src/app/mentions-legales/page.tsx", "utf8")).toContain("e.vatNumber");
  });
});
