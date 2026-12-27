import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "@/lib/auth/permissions";

/** Session simulée : un rôle, un abonnement, éventuellement une tablette ou une application des stores. */
const state = vi.hoisted(() => ({ session: null as unknown, ua: "", fiche: true, restaurants: 2 }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({
  requirePage: async () => state.session,
  currentSession: async () => state.session,
  currentBilling: async () => null,
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": state.ua }) }));
vi.mock("@/lib/services/account/members", async (o) => ({
  ...(await o<object>()),
  accessAdmins: async () => ["Claude Démo"],
}));
vi.mock("@/lib/services/team/my-employee", () => ({ myEmployee: async () => (state.fiche ? { id: "e" } : null) }));
vi.mock("@/lib/services/account/structure", async (o) => ({
  ...(await o<object>()),
  listEstablishments: async () => Array.from({ length: state.restaurants }, () => ({})),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {} }),
  usePathname: () => "/haccp",
  notFound: () => {
    throw new Error("introuvable");
  },
}));

const as = (role: Role, more: object = {}) => {
  state.session = {
    user: { platformAdmin: false, email: "x@exemple.invalid" },
    org: { id: "o", name: "Démo", modulePacks: null, isTest: false },
    ctx: { role, userId: "u", organizationId: "o", establishmentIds: null },
    orgs: [],
    tablet: null,
    ...more,
  };
};
const html = async (page: Promise<ReactElement>) => renderToStaticMarkup(await page);
const sp = (v: Record<string, string> = {}) => ({ searchParams: Promise.resolve(v) });

beforeEach(() => {
  state.ua = "";
  state.fiche = true;
  state.restaurants = 2;
  as("owner");
});

describe("page Aide", () => {
  it("accueil : premiers pas, guides par module, questions, contact", async () => {
    const { default: Page } = await import("@/app/(app)/aide/page");
    const h = await html(Page(sp()));
    for (const x of ["data-aide-depart", "data-aide-modules", "data-aide-faq", "data-aide-contact"])
      expect(h).toContain(x);
    expect(h).toContain("/aide/lexique");
    expect(h).not.toContain("data-aide-ici");
  });
  it("depuis une page : ses guides d'abord, et le retour ; une adresse étrangère est ignorée", async () => {
    const { default: Page } = await import("@/app/(app)/aide/page");
    const h = await html(Page(sp({ depuis: "/planning" })));
    expect(h).toContain("data-aide-ici");
    expect(h).toContain('href="/planning"');
    expect(await html(Page(sp({ depuis: "https://ailleurs.example" })))).not.toContain("ailleurs");
  });
  it("une question : des réponses, ou la question envoyée à ALTAIR", async () => {
    const { default: Page } = await import("@/app/(app)/aide/page");
    expect(await html(Page(sp({ q: "ajouter un frigo" })))).toContain("/aide/ajouter-un-frigo");
    expect(await html(Page(sp({ q: "ebe" })))).toContain("excédent brut");
    const none = await html(Page(sp({ q: "<b>xylophone" })));
    expect(none).toContain("data-help-none");
    expect(none).toContain("sujet=");
    expect(none).not.toContain("<b>xylophone");
  });
});

describe("guide et lexique", () => {
  it("un guide permis ouvre sa page, un guide refusé l'explique, un inconnu est introuvable", async () => {
    const { default: Page, generateMetadata } = await import("@/app/(app)/aide/[slug]/page");
    const p = (slug: string) => ({ params: Promise.resolve({ slug }) });
    expect(await html(Page(p("faire-le-planning")))).toContain("data-guide-open");
    expect((await generateMetadata(p("faire-le-planning"))).title).toBe("Faire le planning de la semaine");
    as("cuisine");
    const refused = await html(Page(p("faire-le-planning")));
    expect(refused).not.toContain("data-guide-open");
    expect(refused).toContain("ouvre pas cette page");
    await expect(Page(p("inconnu"))).rejects.toThrow("introuvable");
  });
  it("le lexique ouvre le mot demandé", async () => {
    const { default: Page } = await import("@/app/(app)/aide/lexique/page");
    expect(await html(Page(sp({ mot: "ebe" })))).toMatch(/<details[^>]*(open=""[^>]*id="ebe"|id="ebe"[^>]*open="")/);
  });
  it("Mon espace : les guides du salarié", async () => {
    const { default: Page } = await import("@/app/mon-planning/aide/page");
    expect(await html(Page(sp()))).toContain("/mon-planning/absences");
  });
  it("Mon espace : la recherche ouvre le bon guide, et dit quand voir le responsable", async () => {
    const { default: Page } = await import("@/app/mon-planning/aide/page");
    const sick = await html(Page(sp({ q: "je suis malade" })));
    expect(sick).toMatch(/<details[^>]*open=""[^>]*id="envoyer-mon-arret-maladie"/);
    expect(await html(Page(sp({ q: "échanger avec un collègue" })))).toContain("data-help-missing");
    const none = await html(Page(sp({ q: "<b>xylophone" })));
    expect(none).toContain("Rien trouvé");
    expect(none).toContain("sujet=");
    expect(none).not.toContain("<b>xylophone");
  });
  it("un geste sans le droit est expliqué, un module absent n'est pas cité", async () => {
    const { default: Page } = await import("@/app/(app)/aide/page");
    as("cuisine");
    const h = await html(Page(sp({ q: "publier le planning" })));
    expect(h).toContain("data-help-locked");
    expect(h).toContain("Publier le planning");
    as("cuisine", { org: { id: "o", name: "Démo", modulePacks: ["haccp"], isTest: false } });
    expect(await html(Page(sp({ q: "publier le planning" })))).not.toContain("data-help-locked");
  });
  it("un geste d'un module masqué dit dans quel module il est, avec le bouton pour l'afficher", async () => {
    const { default: Page } = await import("@/app/(app)/aide/page");
    const org = { id: "o", name: "Démo", modulePacks: ["haccp"], isTest: false };
    as("owner", { org });
    const h = await html(Page(sp({ q: "faire une commande" })));
    expect(h).toContain("data-help-other-module");
    expect(h).toContain("module Achats");
    expect(h).toContain("/?modules=1#gerer-modules");
    expect(h).not.toContain("Rien trouvé");
    expect(await html(Page(sp({ q: "relever les températures" })))).not.toContain("data-help-other-module");
    // Une application des stores n'ouvre pas l'accueil où se choisissent les modules.
    state.ua = "Mozilla/5.0 AltairApp/haccp/1.0";
    expect(await html(Page(sp({ q: "faire une commande" })))).not.toContain("data-help-other-module");
  });
});

describe("aide de la page ouverte", () => {
  it("selon les droits, l'application et la tablette ; rien sans session", async () => {
    const { pageHelpAction } = await import("@/app/(app)/aide/actions");
    const slugs = async (path: string) => (await pageHelpAction(path)).guides.map((g) => g.slug);
    expect(await slugs("/haccp/releves")).toContain("ajouter-un-frigo");
    as("owner", { tablet: { device: { mode: "haccp" } } });
    expect(await slugs("/planning")).toEqual([]);
    expect(await slugs("/haccp")).toContain("relever-les-temperatures");
    // Tour 36 : en lecture seule, l'aide disait « Il n'y a pas encore de guide » alors que le geste existe.
    as("viewer");
    const seul = await pageHelpAction("/achats/commandes");
    expect(seul.guides).toEqual([]);
    expect(seul.locked?.titles).toContain("Passer une commande à un fournisseur");
    expect(seul.locked?.who).toBe("Claude Démo");
    as("owner");
    expect((await pageHelpAction("/achats/commandes")).locked).toBeNull();
    state.session = null;
    expect(await pageHelpAction("/haccp")).toEqual({ guides: [], more: [], locked: null, terms: [] });
    as("owner");
    expect(await pageHelpAction({ faux: 1 } as unknown as string)).toBeTruthy();
  });
  it("tour 89 : l'aide d'une page mène à tous ses gestes, pas seulement aux cinq premiers", async () => {
    const { pageHelpAction } = await import("@/app/(app)/aide/actions");
    for (const path of ["/equipe", "/equipe/21ad0ad8"]) {
      const { guides, more } = await pageHelpAction(path);
      expect(guides).toHaveLength(5);
      expect(more.map((g) => g.slug)).toContain("renouveler-une-periode-dessai");
      expect(more.some((g) => guides.some((x) => x.slug === g.slug))).toBe(false);
    }
    expect((await pageHelpAction("/haccp/huiles")).more).toEqual([]);
    // Un geste de la fiche d'un salarié n'est pas fait sur la page des congés.
    const conges = (await pageHelpAction("/equipe/conges")).more.map((g) => g.slug);
    expect(conges).toContain("rendre-les-jours-feries-travailles");
    expect(conges).not.toContain("ajouter-un-salarie");
    const { default: Page } = await import("@/app/(app)/aide/page");
    const h = await html(Page(sp({ depuis: "/equipe" })));
    expect(h).toContain("data-aide-suite");
    expect(h).toContain("/aide/renouveler-une-periode-dessai");
  });
  it("contre-audit : pas de guide dont le bouton n'existe pas pour ce compte", async () => {
    const { guidesOf } = await import("@/lib/help/access");
    const slugs = async () => (await guidesOf(state.session as Parameters<typeof guidesOf>[0])).map((g) => g.slug);
    expect(await slugs()).toContain("lancer-une-campagne-de-groupe");
    // Le module RH est affiché : la personne s'ajoute dans Équipe, pas dans HACCP.
    expect(await slugs()).not.toContain("ajouter-une-personne-au-haccp");
    state.fiche = false;
    state.restaurants = 1;
    as("owner", { org: { id: "o", name: "Démo", modulePacks: ["haccp"], isTest: false } });
    expect(await slugs()).toContain("ajouter-une-personne-au-haccp");
    as("viewer");
    expect(await slugs()).not.toContain("demander-une-absence");
    state.fiche = true;
    expect(await slugs()).toContain("demander-une-absence");
    as("owner");
    expect(await slugs()).not.toContain("lancer-une-campagne-de-groupe");
  });
  it("tour 37 : une tablette ne propose jamais un guide dont la page lui est refusée", async () => {
    const { guidesOf } = await import("@/lib/help/access");
    const { tabletAllowedPath } = await import("@/lib/services/account/tablets");
    for (const mode of ["haccp", "achats"] as const) {
      as("owner", { tablet: { device: { mode } } });
      const guides = await guidesOf(state.session as Parameters<typeof guidesOf>[0]);
      expect(guides.length).toBeGreaterThan(15);
      expect(guides.filter((g) => !tabletAllowedPath(mode, true, g.href)).map((g) => g.slug)).toEqual([]);
    }
  });
  it("tour 37 : les pages « /moi » des applications ont l'aide du salarié, sans lien vers une page fermée", async () => {
    const { pageHelpAction } = await import("@/app/(app)/aide/actions");
    for (const role of ["owner", "staff"] as const) {
      as(role);
      state.ua = "Mozilla/5.0 AltairApp/pointeuse/1.0";
      const punch = (await pageHelpAction("/moi/pointer")).guides;
      expect(punch[0]?.slug).toBe("pointer-avec-mon-telephone");
      expect(punch.every((g) => g.href === "/moi/pointer")).toBe(true);
      state.ua = "Mozilla/5.0 AltairApp/planning/1.0";
      for (const p of ["/moi", "/moi/equipe", "/moi/signer/12"])
        expect((await pageHelpAction(p)).guides.length, p).toBeGreaterThan(0);
    }
    const { HelpTrigger } = await import("@/components/help/page-help");
    const { PageHelpPanel } = await import("@/components/help/page-help-panel");
    const { createElement } = await import("react");
    // Hors de « /moi » (ici /haccp), un compte salarié seul n'a pas ce bouton ; le volet ne mène pas à la page Aide fermée.
    expect(renderToStaticMarkup(createElement(HelpTrigger, { variant: "line", mine: true }))).toBe("");
    expect(renderToStaticMarkup(createElement(PageHelpPanel, { all: null }))).not.toContain("/aide");
  });
  it("tour 37 : dans une application, un geste fait ailleurs dit où, au lieu de « Rien trouvé »", async () => {
    const { default: Page } = await import("@/app/(app)/aide/page");
    const { default: Guide } = await import("@/app/(app)/aide/[slug]/page");
    state.ua = "Mozilla/5.0 AltairApp/marketing/1.0";
    const pc = await html(Page(sp({ q: "surveiller mon budget publicité" })));
    expect(pc).toContain("data-help-elsewhere");
    expect(pc).toContain("sur votre ordinateur");
    expect(pc).toContain("/marketing-aujourdhui/publicite");
    const other = await html(Page(sp({ q: "relever les températures" })));
    expect(other).toContain("ALTAIR - HACCP");
    // Les liens d'un autre module sont masqués dans l'application : la carte « Ouvrir une page » restait vide.
    expect(other).not.toContain('href="/haccp');
    const guide = await html(Guide({ params: Promise.resolve({ slug: "relever-les-temperatures" }) }));
    expect(guide).toContain("data-elsewhere");
    expect(guide).not.toContain("Votre rôle");
    // Ni sans le droit, ni sur le site.
    as("cuisine");
    expect(await html(Page(sp({ q: "surveiller mon budget publicité" })))).not.toContain("data-help-elsewhere");
    as("owner");
    state.ua = "";
    expect(await html(Page(sp({ q: "relever les températures" })))).not.toContain("data-help-elsewhere");
  });
  it("le déclencheur est un vrai lien, un bouton sur tablette", async () => {
    const { HelpTrigger, PageHelp } = await import("@/components/help/page-help");
    const { PageHelpPanel } = await import("@/components/help/page-help-panel");
    const { createElement } = await import("react");
    expect(renderToStaticMarkup(createElement(HelpTrigger, { variant: "line" }))).toContain("/aide?depuis=%2Fhaccp");
    expect(renderToStaticMarkup(createElement(HelpTrigger, { variant: "icon", tablet: true }))).toContain("<button");
    expect(renderToStaticMarkup(createElement(PageHelpPanel, { tablet: true }))).not.toContain("/idees");
    expect(renderToStaticMarkup(createElement(PageHelpPanel))).toContain("/idees");
    // Le volet ne pèse sur aucun écran tant qu'il n'est pas ouvert.
    expect(renderToStaticMarkup(createElement(PageHelp))).toBe('<span hidden="" data-help-ready="true"></span>');
  });
});
