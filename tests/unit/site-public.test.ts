import { SHIFTS, STAFF, WEEK } from "@/lib/site/demo-semaine";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";
import {
  APPS,
  COMING_SOON,
  FAQ,
  FAQ_THEMES,
  HOME_FAQ,
  IALTAIR,
  MODULES,
  ROLES,
  SECURITY,
  faqOf,
  moduleBySlug,
} from "@/lib/site/catalog";
import { IALTAIR_CERTITUDES, IALTAIR_THEMES } from "@/lib/site/ialtair";
import { CORRECTIVE_ACTIONS } from "@/lib/haccp/corrective-text";
import { lireQuestion } from "@/lib/ialtair/intentions";
import { embaucheDemandee } from "@/lib/ialtair/embauche";
import { fermetureDemandee } from "@/lib/ialtair/fermeture";
import { regleDuTravail } from "@/lib/ialtair/savoir";
import { normaliser } from "@/lib/ialtair/texte";
import { usageDemande } from "@/lib/ialtair/usages";
import { ALL_SITE_PATHS, CONTACT } from "@/lib/site/nav";
import { CONSEIL_THEMES, CONSEILS, conseilPath, conseilShot } from "@/lib/site/conseils";
import sitemap from "@/app/sitemap";
import nextConfig from "../../next.config";
import { formatEuros } from "@/lib/site/format";
import { PHONE_TWINS, phoneVariant } from "@/lib/site/shots";
import { GUIDES } from "@/lib/site/guides";
import { PACKS } from "@/lib/modules/packs";
import { annonceErreursUtile } from "@/lib/site/legal";
import { fr, frDeep, frShown } from "@/lib/site/typo";
import { legalOutline } from "@/components/legal/legal-page";
import { STORE_APPS } from "@/lib/pwa/store-apps";
import { createElement } from "react";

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
  it("ne présente comme disponibles que les modules en service (packs), l'Administratif et l'administration", () => {
    // Administratif n'est pas un pack : il est ouvert à tous les comptes (v0.797).
    const packLabels = [...PACKS.map((p) => p.label), "Administratif"];
    for (const m of MODULES.filter((x) => x.slug !== "multi-etablissements")) expect(packLabels).toContain(m.name);
    const live = MODULES.map((m) => m.name);
    for (const c of COMING_SOON) expect(live).not.toContain(c.name);
  });
  it("la liste « Bientôt » ne promet pas les modules retirés du code (Jonas, 21/12/2026)", () => {
    const names = COMING_SOON.map((c) => c.name);
    for (const n of ["Réservations", "Service du jour", "Documents", "Automatisations"]) expect(names).not.toContain(n);
    expect(SITE_TEXT).not.toContain("plan de salle");
  });
  it("le site annonce les écrans ouverts depuis la v0.961 et ne promet plus « bientôt » ce qui est en service", () => {
    // Pannes et entretien vit dans Administratif depuis la v0.961 : le module « Maintenance » n'est donc plus à venir.
    expect(COMING_SOON.map((c) => c.name)).not.toContain("Maintenance");
    const pages: Record<string, [string, string][]> = {
      "rh-planning": [
        ["Planning proposé", "planning/proposition"],
        ["Bulletins de paie", "rh/bulletins"],
        ["Équipe importée d'un fichier", "equipe/importer"],
      ],
      achats: [
        ["Allergènes de la carte", "menus/allergenes"],
        ["Mise en place", "menus/mise-en-place"],
        ["Prix comparés et hausses", "achats/comparatif"],
        ["Commande groupée", "achats/commandes-groupees"],
      ],
      marketing: [
        ["Votre page de réservation", "reservations-google"],
        ["QR code pour les avis", "reputation/lien"],
        ["Rapport du mois", "marketing-aujourdhui/rapport"],
      ],
      finance: [
        ["Prévisions", "finance/previsions"],
        ["Simulations", "finance/simulations"],
        ["Pré-bilan de l'année", "finance/pre-bilan"],
        ["Abonnements repérés", "finance/abonnements"],
      ],
      haccp: [
        ["Plan de maîtrise sanitaire", "haccp/pms"],
        ["Visite blanche", "haccp/visite-blanche"],
        ["Contrôles officiels", "haccp/controle-officiel"],
        ["Rappels de produits", "haccp/rappels"],
      ],
      administratif: [
        ["Registre de sécurité", "administratif/securite"],
        ["Pannes et entretien", "administratif/pannes"],
        ["Document unique des risques", "rh/duerp"],
      ],
    };
    for (const [slug, list] of Object.entries(pages))
      for (const [title, page] of list) {
        expect(moduleBySlug(slug)!.features.map((f) => f.title)).toContain(title);
        expect(existsSync(join("src/app/(app)", page, "page.tsx")), page).toBe(true);
      }
  });
  it("une adresse inconnue du site garde le menu et propose les modules, sans être indexée", () => {
    const page = readFileSync("src/app/decouvrir/[...inconnue]/page.tsx", "utf8");
    expect(page).toContain("notFound()");
    expect(page).toContain("index: false");
    for (const [, to] of page.matchAll(/: "(\/decouvrir\/[a-z]+)"/g))
      expect(existsSync(join("src/app", to!, "page.tsx")), to).toBe(true);
    expect(readFileSync("src/app/decouvrir/not-found.tsx", "utf8")).toContain('href="/decouvrir/ecosysteme"');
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
    expect(`${bloc!.text} ${bloc!.detail}`.replace("argon2id", "")).not.toMatch(/\d|cinq|quinze|minute/i);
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
    expect(lirePage("src/app/inscription/signup-form.tsx")).not.toMatch(/Finance arrive|bientôt/);
  });
  it("SV-02 : la durée de conservation des sauvegardes annoncée est celle du script du serveur", () => {
    const backup = readFileSync("deploy/backup.sh", "utf8");
    const days = Number(/-name 'altair-\*-daily\.dump' -mtime \+(\d+) -delete/.exec(backup)?.[1]) + 1;
    expect(days).toBe(7);
    const text = SECURITY.find((s) => /sauvegard/i.test(s.title))!.text;
    expect(text).toContain("sept derniers jours");
  });
  it("lien de confirmation parti : l'offre n'est plus rappelée, la suite se passe dans la boîte mail (tour 50)", () => {
    expect(readFileSync("src/app/inscription/page.tsx", "utf8")).toMatch(
      /<SignupForm[\s\S]*offre=\{[\s\S]*data-signup-offer/,
    );
    const form = lirePage("src/app/inscription/signup-form.tsx");
    expect(form.indexOf("{offre}")).toBeGreaterThan(form.indexOf("data-signup-form"));
  });
  it("sécurité : le texte se lit sans connaître l'informatique, le terme exact reste à côté (tour 50)", () => {
    for (const s of SECURITY)
      expect(s.text, s.title).not.toMatch(
        /argon2|hach|AES|HTTPS|serveur|script|témoin|horodat|journal d'audit|ajout seul/i,
      );
    expect(SECURITY.map((s) => s.detail ?? "").join(" ")).toMatch(/argon2id[\s\S]*AES-256/);
    expect(SITE_TEXT).not.toMatch(/horodat/i);
  });
  it("page Tarifs : tous les modules du site sont dits compris, essai jamais annoncé en plus des 6 mois (tour 44)", () => {
    const tarifs = readFileSync("src/components/site/pricing.tsx", "utf8");
    expect(tarifs).toContain("MODULES.map((m) => m.name)");
    expect(tarifs).not.toContain("modules/packs");
    expect(readFileSync("src/app/inscription/page.tsx", "utf8")).not.toMatch(/Ensuite, \{TRIAL_MONTHS\}/);
  });
  it("questions sur le prix : durée de garde et mois dus, comme dans les conditions générales (tour 45)", () => {
    const faq = readFileSync("src/lib/site/pricing-faq.ts", "utf8");
    const cgu = readFileSync("src/app/cgu/article-prix.tsx", "utf8")
      .replace(/&apos;/g, "'")
      .replace(/\s+/g, " ");
    expect(faq).toContain("gardées au moins 90 jours");
    expect(cgu).toContain("garde les données au moins 90 jours");
    expect(faq).toContain("Les mois de l'engagement en cours restent dus");
    expect(cgu).toContain("Les mois de l'engagement restent dus");
  });
  it("texte agrandi à 200 % : une carte du site ne coupe jamais une phrase au bord (tour 46)", () => {
    const css = readFileSync("src/app/decouvrir/site.css", "utf8");
    expect(css).toMatch(/\.site \.st-card \{ overflow-wrap: anywhere; \}/);
    expect(css).toMatch(/\.st-ligne > :last-child \{[^}]*overflow-wrap: anywhere/);
  });
  it("inscription et assistance : le lien partagé a son aperçu (tour 47)", () => {
    for (const f of ["src/app/inscription/page.tsx", "src/app/assistance/page.tsx"])
      expect(readFileSync(f, "utf8")).toContain("= sitePageMeta({");
    // Posée une fois pour tout le site : images de partage et adresses canoniques complètes, aussi hors de /decouvrir (tour 48).
    expect(readFileSync("src/app/layout.tsx", "utf8")).toContain("metadataBase: new URL(siteUrl())");
  });
  it("démonstration : elle finit par la création du compte, et aucun bouton ne ramène à la même page (tour 48)", () => {
    expect(readFileSync("src/app/decouvrir/demonstration/page.tsx", "utf8")).toMatch(/<FinalCta[^>]*second=/);
    const demo = readFileSync("src/components/site/demo.tsx", "utf8");
    expect(demo).toContain('href="/inscription"');
    expect(demo).toContain("aria-label={`Ajouter : ${p.name}`}");
  });
  it("au téléphone, aucune capture d'ordinateur illisible : chacune a sa version téléphone (tour 54)", () => {
    const seules = readdirSync("public/site")
      .filter((f) => f.endsWith("-d.webp"))
      .map((f) => f.replace("-d.webp", ""))
      .filter((n) => !(PHONE_TWINS as readonly string[]).includes(n));
    expect(seules).toEqual([]);
  });
  it("« essai gratuit » est toujours suivi du prix, et rien ne dit qu'ALTAIR est sans frais (tour 52)", () => {
    const fin = readFileSync("src/components/site/parts.tsx", "utf8");
    expect(fin).toContain("data-prix-final");
    expect(fin).toContain("priceLabel(monthQuote().ht)");
    // La page logiciel de restaurant disait encore « Les seuls frais possibles sont ceux de tiers ».
    expect(SITE_TEXT).not.toMatch(/seuls frais/);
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
      "src/app/cgu/article-prix.tsx",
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
    // Une promesse coupée en deux lignes par la mise en forme échappait à la lecture ligne à ligne (audit 360°, C09).
    const split = files.filter((f) => {
      const code = readFileSync(f, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "")
        .replace(/^\| Prix \|.*$/gm, "");
      return PROMISE.test(code.replace(/\s+/g, " "));
    });
    expect(split).toEqual([]);
    const cgu = ["page", "article-prix"].map((f) => readFileSync(`src/app/cgu/${f}.tsx`, "utf8")).join("\n");
    // Prix, durées et délais viennent du code qui les applique : le contrat ne peut pas dire autre chose.
    for (const name of [
      "monthQuote",
      "COMMITMENT_MONTHS",
      "LAUNCH_PLACES",
      "TRIAL_MONTHS",
      "GRACE_DAYS",
      "NOTICE_DAYS",
    ])
      expect(cgu).toContain(name);
    // Prix : jamais pendant un engagement, et annoncé avant la reprise.
    expect(cgu).toMatch(/ne change pas un engagement en cours/);
    expect(cgu).toMatch(/au moins 30 jours avant/);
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

  it("une capture chargée au défilement prend sa largeur réelle, jamais une capture chargée tout de suite (tour 41)", async () => {
    const { shotSizes } = await import("@/lib/site/shots");
    expect(shotSizes("280px")).toBe("auto, 280px");
    expect(shotSizes("280px", true)).toBe("280px");
    for (const f of ["parts", "explorers"]) {
      const code = readFileSync(`src/components/site/${f}.tsx`, "utf8");
      const srcSets = code.match(/srcSet=\{shotSrcSet\(/g)?.length;
      expect(code.match(/sizes=\{shotSizes\(/g)?.length, f).toBe(srcSets);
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
    expect(FAQ.find((f) => f.q.startsWith("Quels modules"))!.a).toContain("Achats, Marketing");
  });

  it("site 100/100 (tour 3) : les onglets de modules de l'accueil restent tous visibles sur tablette", () => {
    // À 820 px, une seule ligne défilante cachait « Multi-établissements » : on passe à la ligne jusqu'à 1280 px (7 modules depuis v0.948).
    const ex = readFileSync("src/components/site/explorers.tsx", "utf8");
    expect(ex).toContain("xl:flex-nowrap xl:overflow-x-auto");
    expect(ex).not.toContain("sm:flex-nowrap");
  });

  it("site 100/100 (tour 3) : au doigt, boutons, onglets et liens du pied de page font au moins 44 px", () => {
    expect(readFileSync("src/app/decouvrir/site.css", "utf8")).toMatch(
      /\.site :is\(button, \[role=tab\], \.st-btn-sm\) \{ min-height: 44px; \}/,
    );
    const footer = readFileSync("src/components/site/footer.tsx", "utf8");
    expect(footer).toContain("pointer-coarse:min-h-11");
    expect(lirePage("src/components/site/header.tsx")).toContain("h-11 w-11");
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
    expect(phoneVariant("/site/inconnue-d.webp")).toBeUndefined();
    expect(phoneVariant("/site/haccp-m.webp")).toBeUndefined();
  });
});

describe("site public : audit 360° (chantier 09)", () => {
  const read = (f: string) => readFileSync(f, "utf8");
  it("typographie : jamais un « : » ou un « ? » seul en début de ligne", () => {
    expect(fr("Prêt ? Oui : « vite » !")).toBe("Prêt\u00a0? Oui\u00a0: «\u00a0vite\u00a0»\u00a0!");
    expect(fr("https://altair.paris")).toBe("https://altair.paris");
    expect(frDeep({ a: ["Un : deux"], n: 3 })).toEqual({ a: ["Un\u00a0: deux"], n: 3 });
    // « e-mail » et « tout-en-un » ne se coupent pas en fin de ligne ; un long mot composé le peut encore.
    expect(frShown("sans e-mail")).toBe("sans e\u2060-\u2060mail");
    expect(frShown("multi-établissements")).toBe("multi-établissements");
    for (const f of FAQ) expect(f.q, f.q).not.toMatch(/ [?:;!]/);
  });
  it("l'accueil répond à cinq questions, toutes tirées de la page FAQ", () => {
    expect(HOME_FAQ).toHaveLength(5);
    for (const f of HOME_FAQ) expect(FAQ).toContain(f);
  });
  it("présente le module Administratif et ses captures", () => {
    const m = moduleBySlug("administratif")!;
    expect(m.features.length).toBeGreaterThan(5);
    expect(phoneVariant(m.shots.desktop.src)).toBe("/site/administratif-m.webp");
  });
  it("ne promet pas une base de produits commune, et décrit la photo de pointage comme un réglage", () => {
    expect(SITE_TEXT).not.toMatch(/commune\s+à\s+tous\s+les\s+membres/);
    expect(SITE_TEXT).not.toMatch(/chaque\s+pointage\s+demande\s+une\s+photo/);
  });
  it("le schéma du groupe dessine aussi ses traits verticaux (dégradé en coordonnées de la page)", () => {
    expect(read("src/components/site/scenes.tsx")).toContain('gradientUnits="userSpaceOnUse"');
  });
  it("un module inconnu répond « Page introuvable », sans se faire indexer", () => {
    expect(read("src/app/decouvrir/modules/[slug]/page.tsx")).toMatch(
      /if \(!m\) return \{ title: "Page introuvable", robots: \{ index: false/,
    );
  });
  it("démonstration : les quatre gestes tiennent sur un téléphone et se parcourent aux flèches", () => {
    const demo = read("src/components/site/demo.tsx");
    expect(demo).toContain("grid-cols-4");
    expect(demo).toContain("ArrowRight");
    // Le haut de la fenêtre de démonstration passait sous le bandeau bleu nuit.
    expect(read("src/app/decouvrir/demonstration/page.tsx")).toContain("relative z-10 -mt-10");
    expect(demo).toContain("aria-labelledby={`demo-tab-${tab}`}");
  });
  it("sur téléphone, l'explorateur de l'accueil montre la capture de téléphone de chaque module", () => {
    expect(read("src/components/site/explorers.tsx")).toContain("phoneVariant(mod.shots.desktop.src)");
    for (const m of MODULES) expect(phoneVariant(m.shots.desktop.src), m.slug).toBeDefined();
  });
  it("menu du haut : ni le focus ni le « survol » d'un doigt n'ouvrent le menu (l'appui le refermait aussitôt)", () => {
    const h = read("src/components/site/header.tsx");
    expect(h).not.toMatch(/onFocus=|onMouseEnter=/);
    expect(h).toContain('e.pointerType === "mouse" && hoverOpen(m.id)');
  });
  it("les tirets gardent leur largeur : pas de chiffres fixes dans les textes à lire", () => {
    expect(read("src/app/decouvrir/site.css")).toMatch(/\.site \{ font-feature-settings: "cv11" 1, "ss01" 1; \}/);
    expect(read("src/app/globals.css")).toMatch(/\.texte-courant \{ font-feature-settings: "cv11" 1, "ss01" 1; \}/);
    for (const f of ["src/components/legal/legal-page.tsx", "src/app/inscription/shell.tsx"])
      expect(read(f), f).toContain("texte-courant");
  });
  it("pages légales : chaque article a son ancre et son entrée au sommaire", () => {
    const art = (t: string) => createElement("section", { key: t }, createElement("h2", null, t), "texte");
    const { outline, body } = legalOutline([art("1. Objet"), createElement("p", { key: "p" }, "x"), art("2. Prix")]);
    expect(outline).toEqual([
      { id: "article-1", title: "1. Objet" },
      { id: "article-2", title: "2. Prix" },
    ]);
    expect(body).toHaveLength(3);
  });
  it("pages légales : logo officiel, retour au site et liens assez hauts pour le doigt (tour 13)", () => {
    const p = read("src/components/legal/legal-page.tsx");
    expect(p).toContain("<AltairWordmark />");
    expect(p).toContain("Retour au site");
    // Tour 49 de l'appli PLANNING : une personne connectée revient à son compte, pas « à la connexion ».
    expect(p).toContain("Retour à Mon compte");
    expect(p).toMatch(/FOOT_LINK = "[^"]*pointer-coarse:min-h-11/);
    expect(p).not.toContain('className="hover:text-fg"');
    // Le menu réduit de l'application ne masque le mot « ALTAIR » que dans ce menu, jamais sur les pages publiques.
    expect(read("src/components/shell/sidebar.tsx")).toContain("<AltairWordmark repliable />");
    for (const f of [
      "src/components/site/header.tsx",
      "src/app/inscription/shell.tsx",
      "src/components/brand/public-link.tsx",
    ])
      expect(read(f), f).not.toContain("repliable");
  });
  it("textes juridiques : d'accord entre eux et avec ce que fait l'application (tour 13)", () => {
    const plain = (f: string) =>
      read(f)
        .replace(/&apos;/g, "'")
        .replace(/\s+/g, " ");
    const privacy = plain("src/app/confidentialite/page.tsx");
    const contract = plain("src/app/sous-traitance/page.tsx");
    // Aucun fournisseur d'IA dans le code : les deux textes disent la même chose.
    expect(privacy).toContain("n'est transmis à un service d'intelligence artificielle");
    expect(contract).toContain("aucun fournisseur d'intelligence artificielle ne reçoit de données");
    expect(contract).not.toContain("sa propre clé");
    // Destinataires nommés dans le contrat : la politique de confidentialité les nomme aussi.
    for (const t of ["Backblaze", "Google Wallet", "Sentry", "Notifications"]) expect(privacy, t).toContain(t);
    // Position du téléphone au pointage : lue, jamais gardée (clock.ts ne garde que distance et précision).
    expect(privacy).toContain("garde la distance et la précision, jamais la position");
    expect(plain("src/app/assistance/page.tsx")).toContain('href="/cgu#article-14"');
    expect(plain("src/app/cgu/page.tsx")).toContain("<h2>14. Suggestions et retours</h2>");
  });
  it("contact : joignable depuis le menu, le pied de page et la FAQ, et par l'adresse /contact (tour 14)", async () => {
    expect(CONTACT.href).toBe("/assistance");
    for (const f of [
      "src/components/site/header.tsx",
      "src/components/site/footer.tsx",
      "src/app/decouvrir/faq/page.tsx",
    ])
      expect(lirePage(f).replace(/import .*;/g, ""), f).toContain("CONTACT");
    const redirects = await nextConfig.redirects!();
    for (const [source, destination] of [
      ["/contact", "/assistance"],
      ["/connexion", "/login"],
      ["/faq", "/decouvrir/faq"],
      ["/demo", "/decouvrir/demonstration"],
    ])
      expect(redirects).toContainEqual({ source, destination, permanent: false });
  });
  it("téléphone : le bouton d'inscription reste dans l'en-tête, retiré si le texte est trop agrandi (tour 56)", () => {
    expect(read("src/components/site/header.tsx")).toContain('className="st-head-cta"');
    expect(read("src/app/decouvrir/site.css")).toContain("(min-width: 22.5em) { .st-head-cta { display: block; } }");
  });
  it("menu du téléphone : sortir de l'en-tête au clavier le referme (tour 14)", () => {
    const h = read("src/components/site/header.tsx");
    expect(h).toMatch(/relatedTarget\)\) \{\s+setOpen\(null\);\s+setDrawer\(false\);/);
  });
  it("plan du site : chaque conseil porte la date de sa dernière vérification, les autres pages aucune (tour 14)", () => {
    const dated = sitemap().filter((e) => e.lastModified);
    expect(dated.map((e) => new URL(e.url).pathname)).toEqual(CONSEILS.map((c) => conseilPath(c.slug)));
    for (const e of dated) expect(e.lastModified).toMatch(/^2026-\d\d-\d\d$/);
  });
  it("petites pages publiques : le logo ALTAIR y est, et « Accès refusé » a son titre (tour 15)", () => {
    for (const p of ["sur-ordinateur", "hors-application"])
      expect(read(`src/app/${p}/page.tsx`), p).toContain("<AltairWordmark");
    // « Accès refusé » prend le cadre des pages de connexion, qui porte le logo (chantier 18, tour 4).
    expect(read("src/app/acces-refuse/page.tsx")).toContain("<AuthShell");
    expect(read("src/app/inscription/shell.tsx")).toContain("<AltairWordmark");
    expect(read("src/app/acces-refuse/page.tsx")).toContain('title: "Accès refusé"');
  });
  it("petits écrans : titres réduits sous 345 px, en-tête non fixe sur un écran très bas (tour 16)", () => {
    const css = read("src/app/decouvrir/site.css");
    expect(css).toMatch(/@media \(max-width: 345px\) \{ \.st-display \{ font-size: 2rem; \}/);
    expect(read("src/components/site/parts.tsx")).toContain("!text-[clamp(min(10vw,2.4rem),6.4vw,5rem)]");
    expect(css).toMatch(/@media \(max-height: 340px\) \{ \.site \.st-head \{ position: absolute; \} \}/);
  });
  it("images de partage : dessinées pour l'accueil, chaque module et chaque solution, en 1200 × 630 (tour 18)", () => {
    const cartes = JSON.parse(read("scripts/site-partage.json")) as Record<string, { titre: string }>;
    const attendues = [...MODULES.map((m) => m.shots.desktop.src), ...GUIDES.map((g) => g.shot.src)];
    for (const src of ["/site/accueil-d.webp", ...attendues]) {
      const nom = src.replace(/^\/site\/|-d\.webp$/g, "");
      expect(cartes[nom]?.titre, nom).toBeTruthy();
      expect(cartes[nom]?.titre.length, nom).toBeLessThanOrEqual(50);
      expect(existsSync(`public/site/${nom}-og.jpg`), nom).toBe(true);
    }
  });
  it("textes juridiques : l'espace avant « : » et « ; » ne se coupe pas, une adresse reste copiable (tour 18)", () => {
    expect(read("src/components/legal/legal-page.tsx")).toContain("legalOutline(frNode(children, fr))");
    expect(fr("Contact : a-b@exemple.fr ; merci")).toBe("Contact\u00a0: a-b@exemple.fr\u00a0; merci");
  });
  it("nouvel inscrit : pas d'annonce d'un prestataire déjà nommé dans son contrat, menu cité par son vrai nom (tour 19)", () => {
    const le = (d: string) => new Date(`${d}T12:00:00+01:00`);
    expect(annonceErreursUtile(le("2026-12-01"), le("2026-12-26"))).toBe(true);
    expect(annonceErreursUtile(le("2026-12-26"), le("2026-12-27"))).toBe(false);
    expect(annonceErreursUtile(le("2026-12-01"), le("2027-01-23"))).toBe(false);
    for (const f of [
      "src/app/(app)/module-chooser.tsx",
      "src/app/(app)/finance/previsions/page.tsx",
      "src/app/(app)/finance/previsions/previsions-evenements.tsx",
      "src/app/decouvrir/ecosysteme/page.tsx",
      ...["", "-commun", "-droits", "-invitations", "-transfert"].map((p) => `src/lib/services/account/members${p}.ts`),
    ])
      expect(read(f), f).not.toMatch(/dans Administration|Administration (→|›)/);
  });
  it("traçabilité : le site promet la lecture du lot et de la date, pas celle des allergènes ou du fournisseur (tour 13)", () => {
    for (const f of ["src/lib/site/catalog.ts", "src/lib/site/guides.ts", "src/lib/site/conseils.ts"]) {
      expect(read(f), f).not.toMatch(/photo de l'étiquette suffit/);
      expect(read(f), f).toMatch(/quand ils sont lisibles/);
    }
  });
  it("pointeuse : la photo est au choix du restaurant dans tous les textes de présentation (tour 13)", () => {
    for (const f of ["src/lib/pwa/module-apps.ts", "src/lib/modules/packs.ts"])
      expect(read(f), f).not.toMatch(/pointeuse avec photo et signature|Pointage avec photo et signature/);
    expect(STORE_APPS.find((a) => a.code === "pointeuse")?.summary).toContain("photo au choix du restaurant");
  });
  it("IA.LTAIR : le site dit qu'aucun service d'intelligence artificielle ne reçoit les chiffres", () => {
    const home = lirePage("src/app/decouvrir/page.tsx").replace(/\s+/g, " ");
    expect(home).toContain("ne partent vers aucun service d&apos;intelligence artificielle");
    expect(IALTAIR.questions).toHaveLength(4);
    for (const f of ["d", "m"]) expect(existsSync(`public/site/ialtair-${f}.webp`)).toBe(true);
  });
  it("page IA.LTAIR : chaque question montrée est comprise par l'application, les mentions sont celles de l'écran (tour 11)", () => {
    const questions = [...IALTAIR_THEMES.flatMap((t) => t.questions), ...IALTAIR.questions];
    expect(questions.length).toBeGreaterThanOrEqual(20);
    // Une urgence ne se traite pas d'abord dans un logiciel : les numéros de secours restent écrits (tour 51).
    expect(IALTAIR_THEMES.find((t) => t.title === "Les urgences")?.note).toMatch(/d'abord le 15, le 18 ou le 112/);
    for (const q of questions) {
      const lu = lireQuestion(q.replace(/\u00a0|\u202f/g, " "));
      const dit = normaliser(q.replace(/\u00a0|\u202f/g, " "));
      const connue = regleDuTravail(dit) ?? fermetureDemandee(dit) ?? embaucheDemandee(dit) ?? usageDemande(dit);
      expect(lu.intentions.length + (connue ? 1 : 0), q).toBeGreaterThan(0);
      expect(lu.ordre, q).toBeNull();
    }
    const ecran = readFileSync("src/app/(app)/ialtair/reponse.tsx", "utf8");
    for (const c of IALTAIR_CERTITUDES) expect(ecran).toContain(`>${c.label}<`);
    for (const f of ["d", "m"]) expect(existsSync(`public/site/ialtair_documents-${f}.webp`)).toBe(true);
  });
  it("démonstration : un relevé hors plage demande une action, avec les mots de l'application (tour 12)", () => {
    const demo = readFileSync("src/components/site/demo.tsx", "utf8");
    expect(demo).not.toContain("sera demandée");
    expect(demo).toContain("data-demo-action");
    const montrees = CORRECTIVE_ACTIONS.filter((a) => /^(?:Porte|Produits transférés|Technicien)/.test(a));
    expect(montrees).toHaveLength(3);
    // SIRET corrigé ou vidé à l'inscription : le message d'erreur du numéro d'avant disparaît aussitôt.
    expect(readFileSync("src/components/structure/siret-autofill.tsx", "utf8")).toMatch(
      /const onInput = \(\) => \{[^}]*setError\(null\);/,
    );
  });
  it("téléphone : pied de page et liste des applications tiennent en peu de place, les mots ne se coupent pas", () => {
    expect(frShown("la base elle-même refuse")).not.toMatch(/elle-même/);
    expect(readFileSync("src/components/site/footer.tsx", "utf8")).toContain("grid-cols-2 gap-x-8");
    expect(readFileSync("src/components/site/stores.tsx", "utf8")).toContain("row-span-2");
    for (const f of ["securite/page.tsx", "modules/[slug]/page.tsx"])
      expect(readFileSync(`src/app/decouvrir/${f}`, "utf8"), f).toContain("frShown(");
  });

  it("création de compte : deux cases par ligne au téléphone, aide du mot de passe à part, retour au site", () => {
    const f = lirePage("src/app/inscription/signup-form.tsx");
    // La règle du mot de passe dans l'intitulé passait à la ligne et décalait les deux cases (tour 5 du chantier 09).
    expect(f).not.toContain("Mot de passe (12");
    expect(f).toContain('aria-describedby="password-aide"');
    expect(f).toContain("Retour au site ALTAIR");
    expect(readFileSync("src/components/site/demo.tsx", "utf8")).toContain("grid grid-cols-3 gap-2");
  });

  it("solutions : chaque page montre une vraie capture, avec sa jumelle téléphone ; métiers sans doublon", () => {
    for (const g of GUIDES) {
      expect(existsSync(`public${g.shot.src}`), g.slug).toBe(true);
      expect(phoneVariant(g.shot.src), g.slug).toBeTruthy();
      expect(g.shot.alt.length, g.slug).toBeGreaterThan(20);
    }
    // Sans script, la liste complète des métiers reste la seule lisible : elle n'est retirée que si le script tourne.
    expect(readFileSync("src/app/decouvrir/site.css", "utf8")).toMatch(
      /@media screen and \(scripting: enabled\) \{\s*\.st-metiers-liste/,
    );
  });

  it("impression : noir sur blanc, sans menu ni pied de page, réponses dépliées ; texte agrandi jamais coupé (tour 10)", () => {
    const css = readFileSync("src/app/decouvrir/site.css", "utf8");
    const impression = css.split("@media print")[1] ?? "";
    expect(impression).toMatch(/\.st-head, \.site footer, \.st-ecran[^}]*display: none/);
    expect(impression).toContain("details::details-content { content-visibility: visible");
    expect(impression).toMatch(/\.st-night \*[^}]*color: #000/);
    expect(css).toContain(".st-ligne { flex-wrap: wrap; }");
    for (const f of ["src/app/decouvrir/securite/page.tsx", "src/app/decouvrir/modules/[slug]/page.tsx"])
      expect(readFileSync(f, "utf8"), f).toContain("st-ligne");
  });
});

describe("conseils pratiques illustrés (audit 360°, tour 20)", () => {
  it.each(CONSEILS.map((c) => [c.slug, c] as const))(
    "%s montre un écran de son module, et le fichier existe",
    (_, c) => {
      const shot = conseilShot(c);
      expect(shot?.alt).toBeTruthy();
      expect(existsSync(join(process.cwd(), "public", shot!.src))).toBe(true);
    },
  );
  it("chaque rubrique de l'index a au moins deux fiches, et aucune fiche n'est oubliée", () => {
    const parTheme = CONSEIL_THEMES.map((t) => CONSEILS.filter((c) => c.theme === t.key).length);
    expect(Math.min(...parTheme)).toBeGreaterThan(1);
    expect(parTheme.reduce((a, b) => a + b, 0)).toBe(CONSEILS.length);
  });
  it("chaque métier montre un vrai écran, avec sa version téléphone", () => {
    for (const r of ROLES) {
      expect(existsSync(`public${r.shot.src}`), r.id).toBe(true);
      expect(r.shot.src.endsWith("-m.webp") || phoneVariant(r.shot.src), r.id).toBeTruthy();
      expect(r.shot.alt.length, r.id).toBeGreaterThan(20);
    }
  });
  it("Mon planning : un compte « Espace salarié » voit aussi l'équipe, le site ne dit pas le contraire", () => {
    expect(SITE_TEXT).not.toMatch(/seulement les (siens|vôtres)/);
  });
});

describe("pages des modules au téléphone (audit 360°, tour 21)", () => {
  it("fonctions en une carte, écrans à glisser, zone accessible au clavier", () => {
    const page = readFileSync("src/app/decouvrir/modules/[slug]/page.tsx", "utf8");
    expect(page).toContain("st-bloc st-fonctions");
    // Accueil et Écosystème (tour 22) : mêmes cartes réunies, écrans coupés en haut.
    expect(lirePage("src/app/decouvrir/page.tsx").match(/st-bloc st-icones/g)).toHaveLength(2);
    expect(readFileSync("src/app/decouvrir/ecosysteme/page.tsx", "utf8")).toContain("st-coupe");
    expect(page).toMatch(/st-ecrans[\s\S]{0,120}tabIndex=\{0\}[\s\S]{0,80}aria-label="Écrans du module"/);
    expect(readFileSync("src/app/decouvrir/site.css", "utf8")).toMatch(
      /\.st-ecrans \{[^}]*scroll-snap-type: x mandatory/,
    );
  });
});

it("captures de téléphone : fichier à la bonne taille, et celle d'ordinateur jamais téléchargée pour rien (tour 22)", () => {
  const parts = readFileSync("src/components/site/parts.tsx", "utf8");
  expect(parts.match(/w-\[68%\] max-w-\[280px\]/g)).toHaveLength(1);
  expect(parts).toMatch(/max-w-\[280px\] sm:hidden"\s+sizes="280px"/);
  expect(parts).toContain('horsDe={eager ? "(width < 40rem)" : undefined}');
});

it("démonstration : la semaine d'exemple respecte les contrats et onze heures de repos (tour 23)", () => {
  const minutes = (h: string) => {
    const [a, b] = h.split("h").map(Number);
    return a! * 60 + b!;
  };
  for (const s of SHIFTS.filter((x) => x !== null)) {
    const duree = s.hours.reduce((n, h) => {
      const [de, a] = h.split(" – ");
      return n + minutes(a!) - minutes(de!);
    }, 0);
    expect(duree, s.label).toBe(s.minutes);
  }
  STAFF.forEach((p, r) => {
    // Il ne manque que le matin du jeudi de Lou : c'est le geste demandé au visiteur.
    const semaine = WEEK[r]!.map((v) => (v === 0 ? 1 : v));
    expect(WEEK[r]!.filter((v) => v === 0)).toHaveLength(p.name === "Lou Essai" ? 1 : 0);
    expect(semaine.reduce((n, v) => n + (SHIFTS[v]?.minutes ?? 0), 0)).toBe(p.contract * 60);
    expect(semaine.filter((v) => SHIFTS[v]?.label === "Repos")).toHaveLength(2);
    semaine.slice(1).forEach((v, d) => {
      const fin = SHIFTS[semaine[d]!]?.hours.at(-1)?.split(" – ")[1];
      const debut = SHIFTS[v]?.hours[0]?.split(" – ")[0];
      if (fin && debut)
        expect(minutes(debut) + 1440 - minutes(fin), `${p.name}, jour ${d + 1}`).toBeGreaterThanOrEqual(660);
    });
  });
});

it("démonstration : la semaine tient au téléphone, et le focus suit le geste (tour 23)", () => {
  const demo = readFileSync("src/components/site/demo.tsx", "utf8");
  expect(demo).toMatch(/lg:hidden">\s*<table className="st-semaine/);
  expect(demo.match(/id=\{`demo-releve-\$\{e\.id\}`\}/g)).toHaveLength(2);
  expect(demo).toContain("Suivant : {suivant.label}");
});

it("accueil : une capture n'est demandée qu'au premier regard sur son onglet, et le métier choisi est annoncé (tour 26)", () => {
  const ex = readFileSync("src/components/site/explorers.tsx", "utf8");
  expect(ex.match(/vus\.includes\(k\)/g)).toHaveLength(2);
  expect(ex).toContain("onPointerDown={() => voir(k)}");
  expect(ex).toMatch(/role="status">\s*\{choisi && `\$\{role\.label\}/);
  expect(ex).toContain("prefers-reduced-motion: reduce");
});

// Tour 28 (25/12) : la question « et si Internet coupe ? » n'avait pas de réponse sur le site.
describe("site : ce qui marche sans Internet", () => {
  it("la FAQ répond, et chaque geste cité a sa file d'attente dans l'application", () => {
    const a = FAQ.find((f) => f.q.includes("Internet coupe"))!.a;
    expect(a).toContain("attend l'accord du responsable");
    expect(a).toContain("demande une connexion");
    expect(readFileSync("src/lib/haccp/offline-queue.ts", "utf8")).toContain("OFFLINE_KEY");
    expect(readFileSync("src/components/purchasing/offline-queue.tsx", "utf8")).toContain("useOfflineQueue");
    expect(readFileSync("src/app/(app)/pointeuse/actions.ts", "utf8")).toContain("kioskOfflineAction");
  });
});

// Tour 32 (25/12) : la page Groupes annonçait « Bientôt » une comparaison déjà en service depuis des semaines.
describe("site : la page Groupes dit vrai sur la comparaison des restaurants", () => {
  it("la comparaison est présentée en service, et les deux tableaux existent dans l'application", () => {
    const page = readFileSync("src/app/decouvrir/groupes/page.tsx", "utf8");
    const [today, soon] = page.split("Bientôt</span>");
    expect(today).toContain("Comparaison des établissements");
    expect(soon).not.toContain("Comparaison des établissements");
    expect(readFileSync("src/app/(app)/finance/mon-argent/comparison.tsx", "utf8")).toContain("Par restaurant");
    for (const p of ["haccp/groupe", "achats/etablissements"])
      expect(readFileSync(`src/app/(app)/${p}/page.tsx`, "utf8").length).toBeGreaterThan(0);
  });
});

// Tour 35 (25/12) : quatorze questions à la suite, sans repère. Elles sont rangées par thème.
describe("site : questions fréquentes par thème", () => {
  it("chaque question figure dans un seul thème", () => {
    const shown = FAQ_THEMES.flatMap((t) => faqOf(t.starts)).map((f) => f.q);
    expect([...shown].sort()).toEqual(FAQ.map((f) => f.q).sort());
    for (const t of FAQ_THEMES) for (const q of t.starts) expect(faqOf([q]), q).toHaveLength(1);
  });
  it("le choix des modules est annoncé au bon moment, comme sur l'inscription", () => {
    expect(FAQ.find((f) => f.q.startsWith("Dois-je utiliser"))!.a).toContain("À votre première connexion");
    expect(lirePage("src/app/inscription/signup-form.tsx")).toContain("à la première connexion");
  });
});

// Tour 35 (25/12) : un lien périmé laissait deux petits liens ; les mentions légales, une liste à puces sans lien d'appel.
describe("inscription et mentions légales : l'étape suivante se voit", () => {
  it("lien périmé : « Recevoir un nouveau lien » est le bouton principal, le mot de passe peut être relu", () => {
    const box = readFileSync("src/app/inscription/confirmer/confirm-box.tsx", "utf8");
    expect(box).toMatch(/href="\/inscription\/renvoyer" className=\{buttonClass\("primary"\)\}/);
    expect(box).toContain("<PasswordInput");
  });
  it("lien parti : une adresse mal tapée se corrige, saisie gardée sauf le mot de passe (tour 43)", () => {
    const f = lirePage("src/app/inscription/signup-form.tsx");
    expect(f).toContain("Corriger mon adresse e-mail");
    expect(f).toContain('!["password", "confirm"].includes(nom)');
    // La saisie se remet par identifiant : sans lui, les conditions acceptées étaient à recocher (C12-153).
    expect(f).toMatch(/type="checkbox"\s+id="acceptTerms"\s+name="acceptTerms"/);
    for (const page of ["signup-form", "renvoyer/resend-form", "confirmer/confirm-box"])
      expect(lirePage(`src/app/inscription/${page}.tsx`), page).toContain("<AuthResult");
    // « Si un compte existe… » ne dit pas que l'adresse est fausse : la faute de frappe se voit avant l'envoi (tour 53).
    expect(readFileSync("src/app/mot-de-passe-oublie/forgot-form.tsx", "utf8")).toContain("<EmailInput");
  });
  it("mentions légales : téléphone et e-mail se touchent, les montants ne se coupent pas", () => {
    const page = readFileSync("src/app/mentions-legales/page.tsx", "utf8");
    expect(page).toContain("telHref(");
    expect(page).toContain("mailto:");
    expect(readFileSync("src/lib/site/legal.ts", "utf8")).not.toMatch(/\d 000/);
  });
});

// Tour 36 (25/12) : après la première image, les pages Solutions n'étaient plus que du texte.
describe("site : chaque page Solutions montre deux écrans", () => {
  it("la seconde capture existe, avec sa version téléphone", async () => {
    const { GUIDES } = await import("@/lib/site/guides");
    for (const g of GUIDES) {
      const shots = g.sections.flatMap((s) => (s.shot ? [s.shot] : []));
      expect(shots, g.slug).toHaveLength(1);
      expect(shots[0]!.src, g.slug).not.toBe(g.shot.src);
      for (const f of [shots[0]!.src, shots[0]!.src.replace("-d.webp", "-m.webp")])
        expect(existsSync(`public${f}`), f).toBe(true);
    }
  });
});

// Tour 37 (25/12) : l'Écosystème listait jusqu'à quinze fonctions par module, sans accès direct ; un « e-mail » s'y coupait.
describe("site : l'Écosystème se parcourt vite", () => {
  const page = readFileSync("src/app/decouvrir/ecosysteme/page.tsx", "utf8");
  it("un lien mène à chaque module, et les textes gardent leurs mots composés entiers", () => {
    expect(page).toContain("href={`#m-${m.slug}`}");
    expect(page).toContain("id={`m-${m.slug}`}");
    expect(page).toContain("frShown(m.tagline)");
    expect(page).toContain("frShown(m.intro)");
  });
});
