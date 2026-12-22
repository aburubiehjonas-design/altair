import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APPS, COMING_SOON, FAQ, MODULES, ROLES, SECURITY, moduleBySlug } from "@/lib/site/catalog";
import { ALL_SITE_PATHS } from "@/lib/site/nav";
import { formatEuros } from "@/lib/site/format";
import { PHONE_TWINS, phoneVariant } from "@/lib/site/shots";
import { PACKS } from "@/lib/modules/packs";

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const SITE_FILES = [...walk("src/app/decouvrir"), ...walk("src/components/site"), ...walk("src/lib/site")];
const SITE_TEXT = SITE_FILES.map((f) => readFileSync(f, "utf8")).join("\n");

// Site public (v0.310) : règles posées par le porteur le 10/12/2026.
describe("site public : montants", () => {
  it("écrit les montants à la française sans flottant", () => {
    expect(formatEuros(1999)).toBe("19,99\u00a0€");
    expect(formatEuros(249588)).toBe("2\u202f495,88\u00a0€");
    expect(formatEuros(6800)).toBe("68\u00a0€");
  });
});

// Demande du porteur (18/12/2026) : jamais le nom d'un logiciel concurrent sur le site public.
describe("site public : aucun nom de concurrent", () => {
  it("ni comparateur, ni calculateur, ni page « alternative à », ni nom d'éditeur concurrent", () => {
    for (const d of ["comparateur", "calculateur", "alternatives"])
      expect(existsSync(join("src/app/decouvrir", d)), d).toBe(false);
    const text =
      SITE_TEXT + readFileSync("src/lib/site/catalog.ts", "utf8") + readFileSync("src/lib/site/guides.ts", "utf8");
    expect(text).not.toMatch(
      /\b(Combo|Skello|Traqfood|Yokitup|BackResto|Snapshift|Agendrix|Planday|Epack|Octopus|Inpulse|Melba|Malou|Lightspeed|Zelty|Popvalet|Kelio|artichaut)\b/i,
    );
  });
});

describe("site public : contenu", () => {
  it("ne présente comme disponibles que les modules en service (packs) et l'administration", () => {
    const packLabels = PACKS.map((p) => p.label);
    for (const m of MODULES.filter((x) => x.slug !== "multi-etablissements")) expect(packLabels).toContain(m.name);
    const live = MODULES.map((m) => m.name);
    for (const c of COMING_SOON) expect(live).not.toContain(c.name);
  });
  it("la liste « Bientôt » ne promet pas les modules retirés du code (Jonas, 21/12/2026)", () => {
    const names = COMING_SOON.map((c) => c.name);
    for (const n of ["Réservations", "Service du jour", "Documents", "Automatisations"]) expect(names).not.toContain(n);
    expect(SITE_TEXT).not.toContain("plan de salle");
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
          : p.includes("/conseils/")
            ? "src/app/decouvrir/conseils/[slug]"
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
    // Refonte du 20/12/2026 : le retour au site passe par le logo du cadre des pages de compte.
    expect(readFileSync("src/app/login/page.tsx", "utf8")).toContain("<AuthShell");
    expect(readFileSync("src/app/inscription/shell.tsx", "utf8")).toContain('href="/decouvrir"');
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
    // Refonte du 20/12/2026 : la phrase qui listait les modules sous le bouton d'inscription est retirée (choix à la première connexion).
    expect(readFileSync("src/app/inscription/signup-form.tsx", "utf8")).not.toMatch(/Finance arrive|bientôt/);
  });
  it("SV-02 : la durée de conservation des sauvegardes annoncée est celle du script du serveur", () => {
    const backup = readFileSync("deploy/backup.sh", "utf8");
    const days = Number(/-name 'altair-\*-daily\.dump' -mtime \+(\d+) -delete/.exec(backup)?.[1]) + 1;
    expect(days).toBe(7);
    const text = SECURITY.find((s) => /sauvegard/i.test(s.title))!.text;
    expect(text).toContain("sept derniers jours");
  });
  it("aucune promesse de gratuité permanente ; prix et offre tirés du module de tarifs (offre payante du 21/12)", () => {
    // L'offre de lancement et l'essai sont gratuits pour une durée annoncée : jamais « à vie », « jamais payant » ni « 0 € ».
    const PROMISE =
      /jamais payant|sans limite ni supplément|(?<!\d)(?<!\d )0(?:&nbsp;|\u00a0| )€|sans rien payer|rien à payer|à vie\b/i;
    const files = [
      ...SITE_FILES.filter((f) => /\.(tsx?|md)$/.test(f)),
      "src/app/llms.txt/route.ts",
      "src/app/inscription/page.tsx",
      "src/app/cgu/page.tsx",
      "src/app/mentions-legales/page.tsx",
      "src/app/assistance/page.tsx",
      "src/app/(app)/aide/applications/page.tsx",
      "src/lib/mail/layout.ts",
      ...readdirSync("mobile/store")
        .filter((f) => f.endsWith(".md"))
        .map((f) => join("mobile/store", f)),
    ];
    const hits = files.flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .filter((l) => PROMISE.test(l) && !/^\s*(\/\/|\*|\/\*)/.test(l) && !/^\| Prix \|/.test(l))
        .map((l) => `${f}: ${l.trim().slice(0, 80)}`),
    );
    expect(hits).toEqual([]);
    const cgu = readFileSync("src/app/cgu/page.tsx", "utf8");
    // Prix, durées et délais viennent du code qui les applique : le contrat ne peut pas dire autre chose.
    for (const name of ["MODULE_PRICE_CENTS", "ALL_MODULES_PRICE_CENTS", "LAUNCH_PLACES", "TRIAL_MONTHS", "GRACE_DAYS"])
      expect(cgu).toContain(name);
    expect(cgu).toMatch(/au moins 30 jours à\s+l&apos;avance/);
    // Un seul mot pour le restaurant inscrit : « membre » (décision du porteur du 21/12).
    expect(cgu.slice(cgu.indexOf("export default"))).not.toMatch(/\b(le|du|au|par)\s+client\b/i);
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
    const items = [
      ...MODULES.map((m) => [m.seoTitle, m.seoDescription] as const),
      ...GUIDES.map((g) => [g.metaTitle, g.metaDescription] as const),
    ];
    for (const [title, description] of items) {
      expect(`${title} · ALTAIR`.length, title).toBeLessThanOrEqual(65);
      expect(description.length, description).toBeLessThanOrEqual(160);
    }
  });

  it("site 100/100 : l'accueil et chaque page fixe du site tiennent aussi dans un résultat Google", () => {
    const pages = [
      "src/app/decouvrir/page.tsx",
      ...readdirSync("src/app/decouvrir").map((d) => join("src/app/decouvrir", d, "page.tsx")),
    ];
    let n = 0;
    for (const f of pages.filter((x) => existsSync(x))) {
      const meta = /export const metadata: Metadata = sitePageMeta\(\{([\s\S]*?)\n\}\);/.exec(
        readFileSync(f, "utf8"),
      )?.[1];
      if (!meta) continue;
      const raw = /title:\s*"([^"]+)"/.exec(meta)?.[1] ?? "";
      const title = /absolute: true/.test(meta) ? raw : `${raw} · ALTAIR`;
      const description = /description:\s*"([^"]+)"/.exec(meta)?.[1] ?? "";
      expect(title.length, `${f} : ${title}`).toBeLessThanOrEqual(65);
      expect(description.length, `${f} : ${description}`).toBeGreaterThan(80);
      expect(description.length, `${f} : ${description}`).toBeLessThanOrEqual(160);
      n++;
    }
    expect(n).toBeGreaterThanOrEqual(8);
  });

  it("site 100/100 (tour 1) : chaque page a son propre aperçu de partage (titre, adresse, nom du site)", async () => {
    const { sitePageMeta } = await import("@/lib/site/social");
    const m = sitePageMeta({ title: "FAQ", description: "d", path: "/decouvrir/faq" });
    expect(m.openGraph).toMatchObject({
      url: "/decouvrir/faq",
      title: "FAQ · ALTAIR",
      siteName: "ALTAIR",
      locale: "fr_FR",
    });
    expect(m.twitter).toMatchObject({ title: "FAQ · ALTAIR" });
    expect(sitePageMeta({ title: "A", description: "d", path: "/", absolute: true }).openGraph).toMatchObject({
      title: "A",
    });
    // Toute page du site passe par sitePageMeta : sinon Next.js reprend l'aperçu de l'accueil (ou perd le nom du site).
    const walkPages = (d: string): string[] =>
      readdirSync(d).flatMap((f) => {
        const p = join(d, f);
        return statSync(p).isDirectory() ? walkPages(p) : f === "page.tsx" ? [p] : [];
      });
    for (const f of walkPages("src/app/decouvrir")) expect(readFileSync(f, "utf8"), f).toContain("sitePageMeta(");
  });

  it("site 100/100 (tour 2) : pas de promesse fausse sur le catalogue Achats ni sur la vue financière du groupe", () => {
    // Depuis le 11/12, chaque restaurant gère ses propres fournisseurs : un nouveau compte démarre vide (import possible).
    expect(SITE_TEXT).not.toMatch(/catalogue déjà rempli|Base Achats commune/);
    // Le module Finance montre déjà le bénéfice du groupe : il n'est plus « à venir ».
    expect(SITE_TEXT).not.toContain("La vue financière du groupe arrive");
    expect(SITE_TEXT).not.toContain("Chiffre d'affaires consolidé");
    expect(FAQ.find((f) => f.q.startsWith("Quels modules"))!.a).toContain("fiches techniques), Marketing");
  });

  it("site 100/100 (tour 3) : les 6 onglets de modules de l'accueil restent tous visibles sur tablette", () => {
    // À 820 px, une seule ligne défilante cachait « Multi-établissements » : on passe à la ligne jusqu'à 1024 px.
    const ex = readFileSync("src/components/site/explorers.tsx", "utf8");
    expect(ex).toContain("lg:flex-nowrap lg:overflow-x-auto");
    expect(ex).not.toContain("sm:flex-nowrap");
  });

  it("site 100/100 (tour 3) : au doigt, boutons, onglets et liens du pied de page font au moins 44 px", () => {
    expect(readFileSync("src/app/decouvrir/site.css", "utf8")).toMatch(
      /\.site :is\(button, \[role=tab\], \.st-btn-sm\) \{ min-height: 44px; \}/,
    );
    const footer = readFileSync("src/components/site/footer.tsx", "utf8");
    expect(footer).toContain("pointer-coarse:min-h-11");
    expect(readFileSync("src/components/site/header.tsx", "utf8")).toContain("h-11 w-11");
  });
});

describe("site public : mentions légales complètes (audit SV-09)", () => {
  it("numéro de TVA d'AJM cohérent avec son SIREN, contact non personnel", async () => {
    const { EDITOR } = await import("@/lib/site/legal");
    const siren = Number(EDITOR.registration!.replace(/\D/g, "").slice(0, 9));
    expect(EDITOR.vatNumber).toBe(`FR${String((12 + 3 * (siren % 97)) % 97).padStart(2, "0")}${siren}`);
    // Contact : la boîte d'ALTAIR choisie par Jonas le 20/12 (v0.689), jamais sa boîte personnelle.
    expect(EDITOR.email).toBe("aburubiehaltair@gmail.com");
    expect(readFileSync("src/app/mentions-legales/page.tsx", "utf8")).toContain("e.vatNumber");
  });
});

describe("CGU v0.742 : propriété et retours des membres", () => {
  it("garde les articles de protection, numérotés de 1 à 22 dans l'ordre", () => {
    const cgu = readFileSync("src/app/cgu/page.tsx", "utf8");
    const nums = [...cgu.matchAll(/<h2>(\d+)\. /g)].map((m) => Number(m[1]));
    expect(nums).toEqual(Array.from({ length: 22 }, (_, i) => i + 1));
    for (const marker of [
      "data-cgu-propriete",
      "data-cgu-retours",
      "data-cgu-usages-interdits",
      "data-cgu-confidentialite",
      "data-cgu-marque",
      "data-cgu-manquements",
      "data-cgu-accord-complet",
      "data-cgu-tribunal",
      "data-cgu-rgpd",
      "data-cgu-documents-rh",
    ])
      expect(cgu).toContain(marker);
    expect(cgu).toContain("ne donne à son auteur aucun droit sur ALTAIR");
    expect(readFileSync("src/app/assistance/page.tsx", "utf8")).toContain("article 14 des CGU");
  });
});

// Site 100/100 (21/12) : sur téléphone, une capture d'ordinateur réduite à 360 px est illisible ; sa jumelle téléphone la remplace.
describe("site public : captures lisibles sur téléphone", () => {
  it("chaque jumelle téléphone déclarée existe et seules les captures d'ordinateur en ont une", () => {
    for (const n of PHONE_TWINS) {
      expect(existsSync(join("public/site", `${n}-m.webp`)), n).toBe(true);
      expect(existsSync(join("public/site", `${n}-d.webp`)), n).toBe(true);
    }
    expect(phoneVariant("/site/haccp_releves-d.webp")).toBe("/site/haccp_releves-m.webp");
    expect(phoneVariant("/site/finance_benefice-d.webp")).toBeUndefined();
    expect(phoneVariant("/site/haccp-m.webp")).toBeUndefined();
  });
});
