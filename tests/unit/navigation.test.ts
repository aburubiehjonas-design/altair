import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROLES, hasPermission, type AccessContext, type Permission, type Role } from "@/lib/auth/permissions";
import { visibleModules } from "@/lib/modules/registry";
import { MODULE_ENTRY, PERSONAL_ENTRIES, TAB_ENTRY, landingFor, navigationFor } from "@/lib/shell/navigation";
import { tabLabel } from "@/components/shell/tab-bar";
import { DASHBOARD_PRESETS } from "@/lib/dashboard/layouts";
import { JOB_PROFILES, profilePermissions } from "@/lib/auth/job-profiles";

/** Droit exigé par `requirePage` dans la page d'un chemin (null : page ouverte à tout compte connecté). */
function pagePermission(href: string): Permission | null | undefined {
  const file = path.join("src/app/(app)", href === "/" ? "" : href, "page.tsx");
  if (!existsSync(file)) return undefined;
  const m = readFileSync(file, "utf8").match(/requirePage\(\s*(?:"([^"]+)")?\s*\)/g);
  if (!m) return undefined;
  // Accueil : plusieurs appels, le dernier porte le droit du tableau de bord.
  const last = m[m.length - 1]!.match(/"([^"]+)"/);
  return last ? (last[1] as Permission) : null;
}

const ctxOf = (role: Role): AccessContext => ({ userId: "u", organizationId: "o", role, establishmentIds: null });

describe("Menu et onglets calculés depuis les droits (MET-001, MET-002, UX-004)", () => {
  it("chaque module du menu a un droit d'entrée, égal au droit exigé par sa page", () => {
    for (const m of visibleModules()) {
      expect(MODULE_ENTRY[m.slug], m.slug).toBeDefined();
      const p = pagePermission(m.href);
      if (p) expect(MODULE_ENTRY[m.slug], `${m.slug} (${m.href})`).toContain(p);
    }
  });

  it("chaque onglet et chaque entrée personnelle exige le droit de sa page", () => {
    for (const [href, perm] of Object.entries(TAB_ENTRY)) {
      const p = pagePermission(href);
      expect(p, href).not.toBeUndefined();
      if (p) expect(perm, href).toBe(p);
    }
    for (const e of PERSONAL_ENTRIES) {
      const p = pagePermission(e.href);
      if (p) expect(e.permission, e.href).toBe(p);
    }
  });

  it("aucun rôle ne voit un lien qui mène à « Accès refusé »", () => {
    for (const role of ROLES) {
      const ctx = ctxOf(role);
      for (const hasEmployee of [true, false]) {
        const nav = navigationFor(ctx, { hasEmployee });
        for (const slug of nav.modules) for (const p of MODULE_ENTRY[slug]!) expect(hasPermission(ctx, p), `${role} ${slug}`).toBe(true);
        for (const href of [...nav.personal, ...nav.tabs]) {
          const p = pagePermission(href);
          if (p) expect(hasPermission(ctx, p), `${role} ${href}`).toBe(true);
        }
        // « Rôles par module » seul n'a aucun droit : il n'existe jamais sans au moins un module (tests/unit/module-roles.test.ts).
        if (role !== "module") expect(nav.tabs.length, role).toBeGreaterThanOrEqual(3);
        expect(new Set(nav.tabs).size).toBe(nav.tabs.length);
        // Deux onglets ne portent jamais le même nom, quelle que soit la fonction choisie.
        for (const preset of [null, ...DASHBOARD_PRESETS.map((x) => x.code)]) {
          const tabs = navigationFor(ctx, { hasEmployee, preset }).tabs;
          const labels = tabs.map((h) => tabLabel(h, tabs).label);
          expect(new Set(labels).size, `${role} ${preset} ${labels.join(",")}`).toBe(labels.length);
        }
      }
    }
  });

  it("RH et Achats retrouvent leurs modules ; le chef ne voit plus la finance", () => {
    const rh = navigationFor(ctxOf("rh"), { hasEmployee: true });
    expect(rh.limited).toBe(true);
    expect(rh.modules).toEqual(expect.arrayContaining(["rh", "planning", "pointeuse"]));
    expect(rh.personal).not.toContain("/haccp");
    expect(rh.tabs.slice(0, 3)).toEqual(["/equipe", "/planning", "/pointeuse"]);

    const achats = navigationFor(ctxOf("purchasing"), { hasEmployee: true });
    expect(achats.modules).toEqual(expect.arrayContaining(["achats", "fournisseurs", "stocks"]));
    expect(achats.tabs[0]).toBe("/achats/commandes");

    const chef = navigationFor(ctxOf("chef"), { hasEmployee: true });
    expect(chef.modules).toEqual(expect.arrayContaining(["stocks", "haccp", "menus"]));
    for (const slug of chef.modules) expect(MODULE_ENTRY[slug], slug).not.toContain("finance.view");
    expect(chef.modules).not.toContain("finance");
  });

  it("espace personnel : planning et pointage seulement avec une fiche salarié reliée ; compte Cuisine avec sa borne", () => {
    expect(navigationFor(ctxOf("owner"), { hasEmployee: false }).personal).not.toContain("/moi");
    expect(navigationFor(ctxOf("owner"), { hasEmployee: true }).personal).toEqual(expect.arrayContaining(["/moi", "/moi/pointer"]));
    const kiosk = navigationFor(ctxOf("cuisine"), { hasEmployee: false });
    expect(kiosk.kiosk).toBe(true);
    expect(kiosk.personal).toEqual(expect.arrayContaining(["/haccp", "/pointeuse/borne", "/profil"]));
    expect(kiosk.personal).not.toContain("/moi");
  });

  it("onglets du téléphone selon la fonction choisie ou proposée", () => {
    expect(navigationFor(ctxOf("controller"), { hasEmployee: false }).tabs).toEqual(["/", "/finance/resultat", "/banque", "/alertes", "/rapports"]);
    expect(navigationFor(ctxOf("owner"), { hasEmployee: false, preset: "cuisine" }).tabs).toEqual(["/", "/stocks", "/stocks/inventaires", "/achats/commandes", "/haccp"]);
    expect(navigationFor(ctxOf("staff"), { hasEmployee: true }).tabs).toEqual(["/moi", "/moi/pointer", "/service", "/moi/profil"]);
  });

  it("chaque profil métier : aucun lien vers « Accès refusé » ; le profil paie a « Mon compte » sans être une borne", () => {
    for (const p of JOB_PROFILES) {
      const ctx: AccessContext = { ...ctxOf(p.role), permissions: new Set(profilePermissions(p)) };
      for (const hasEmployee of [true, false]) {
        const nav = navigationFor(ctx, { hasEmployee });
        for (const slug of nav.modules) for (const x of MODULE_ENTRY[slug]!) expect(hasPermission(ctx, x), `${p.code} ${slug}`).toBe(true);
        for (const href of [...nav.personal, ...nav.tabs]) {
          const need = pagePermission(href);
          if (need) expect(hasPermission(ctx, need), `${p.code} ${href}`).toBe(true);
        }
        expect(nav.tabs.length, p.code).toBeGreaterThanOrEqual(3);
      }
    }
    const paie = navigationFor({ ...ctxOf("rh"), permissions: new Set(profilePermissions(JOB_PROFILES.find((x) => x.code === "paie")!)) }, { hasEmployee: false });
    expect(paie.kiosk).toBe(false);
    expect(paie.personal).toContain("/profil");
    expect(paie.personal).not.toContain("/pointeuse/borne");
    expect(paie.modules).toEqual(expect.arrayContaining(["rh", "planning", "pointeuse"]));
  });

  it("page d'arrivée de chaque rôle et de chaque profil métier : toujours une page permise", () => {
    const subjects: [string, AccessContext][] = [
      ...ROLES.map((r): [string, AccessContext] => [r, ctxOf(r)]),
      ...JOB_PROFILES.map((p): [string, AccessContext] => [p.code, { ...ctxOf(p.role), permissions: new Set(profilePermissions(p)) }]),
    ];
    for (const [name, ctx] of subjects) for (const hasEmployee of [true, false]) {
      const to = landingFor(ctx, { hasEmployee });
      const need = pagePermission(to);
      expect(need, `${name} → ${to}`).not.toBeUndefined();
      if (need) expect(hasPermission(ctx, need), `${name} → ${to}`).toBe(true);
    }
    expect(landingFor({ ...ctxOf("rh"), permissions: new Set(profilePermissions(JOB_PROFILES.find((x) => x.code === "paie")!)) }, { hasEmployee: false })).toBe("/equipe");
  });

  it("compte Cuisine sans la borne : au moins trois onglets", () => {
    const perms = new Set(profilePermissions({ code: "x", label: "x", role: "cuisine", add: [], remove: ["clock.kiosk"], hint: "" }));
    expect(navigationFor({ ...ctxOf("cuisine"), permissions: perms }, { hasEmployee: false }).tabs.length).toBeGreaterThanOrEqual(3);
  });
});

describe("Centrale d'achat réservée à l'administration ALTAIR (v0.233)", () => {
  it("client : ni Fournisseurs, ni Mercuriales, ni Meilleur prix ; Commander, Réceptions, Commandes, Inventaires, Fiches techniques et Tablettes restent", async () => {
    const { purchasingEntries } = await import("@/lib/shell/categories");
    const { isCentralPurchasing, isCentralPurchasingPath } = await import("@/lib/purchasing/central");
    const all = ["achats", "stocks", "menus"];
    const client = purchasingEntries(all, false).map((e) => e.href);
    expect(client).toEqual(expect.arrayContaining(["/achats/catalogue", "/achats/receptions", "/achats/commandes", "/stocks/inventaires", "/menus", "/achats/appareils"]));
    expect(client).not.toEqual(expect.arrayContaining(["/fournisseurs"]));
    for (const h of ["/fournisseurs", "/achats/mercuriales", "/achats/comparatif"]) expect(client).not.toContain(h);
    expect(purchasingEntries(all, true).map((e) => e.href)).toEqual(expect.arrayContaining(["/fournisseurs", "/achats/mercuriales", "/achats/comparatif"]));
    expect(isCentralPurchasingPath("/achats/prix/abc")).toBe(true);
    expect(isCentralPurchasingPath("/fournisseurs/123/logo")).toBe(false); // logos affichés dans Commander
    expect(isCentralPurchasingPath("/achats/catalogue")).toBe(false);
    expect([isCentralPurchasing({ platformAdmin: false, platformPurchasing: false }), isCentralPurchasing({ platformAdmin: false, platformPurchasing: true })]).toEqual([false, true]);
    const ctx = { role: "owner" } as unknown as AccessContext;
    const tabs = (central: boolean) => navigationFor({ ...ctx, role: "purchasing" } as AccessContext, { hasEmployee: false, centralPurchasing: central }).tabs;
    expect(tabs(false)).not.toContain("/fournisseurs");
  });
  it("restaurant : juste la base (v0.235), commander, commandes, réceptions, demandes d'avoir, inventaires, fiches, tablettes", async () => {
    const { purchasingEntries } = await import("@/lib/shell/categories");
    const { isCentralPurchasingPath } = await import("@/lib/purchasing/central");
    const all = ["achats", "stocks", "menus"];
    expect(purchasingEntries(all, false).map((e) => e.href)).toEqual(["/achats/catalogue", "/achats/receptions", "/stocks/inventaires", "/achats/commandes", "/achats/avoirs", "/menus", "/achats/appareils"]);
    const admin = purchasingEntries(all, true).map((e) => e.href);
    expect(admin).toEqual(expect.arrayContaining(["/stocks", "/stocks/pertes", "/achats", "/achats/reglages", "/achats/accueil"]));
    expect(admin).not.toContain("/achats/avoirs"); // inclus dans « Factures et avoirs »
    for (const h of ["/achats", "/achats/factures/nouvelle", "/achats/reglages", "/stocks", "/stocks/pertes", "/stocks/produits/1", "/stocks/seuils"]) expect(isCentralPurchasingPath(h), h).toBe(true);
    for (const h of ["/achats/catalogue", "/achats/commandes/1", "/achats/receptions", "/achats/avoirs/1", "/stocks/inventaires", "/stocks/inventaires/1", "/achats/accueil", "/menus"]) expect(isCentralPurchasingPath(h), h).toBe(false);
    expect(isCentralPurchasingPath("/fournisseurs?vue=planning")).toBe(true);
    const ctx = { role: "purchasing" } as unknown as AccessContext;
    expect(navigationFor(ctx, { hasEmployee: false, centralPurchasing: false }).tabs).not.toContain("/stocks");
  });
  it("compte ALTAIR (v0.242) : supervision des établissements et centrale, sans Commander ni Réceptions", async () => {
    const { categoriesFor, platformPurchasingEntries } = await import("@/lib/shell/categories");
    expect(platformPurchasingEntries(["achats"]).map((e) => e.href)).toEqual(["/plateforme/commandes", "/plateforme/avoirs", "/plateforme/fiches", "/plateforme/inventaires", "/plateforme/achats", "/achats/mercuriales", "/fournisseurs", "/achats/comparatif"]);
    expect(platformPurchasingEntries([]).map((e) => e.href)).toEqual(["/plateforme/commandes", "/plateforme/avoirs", "/plateforme/fiches", "/plateforme/inventaires", "/plateforme/achats"]);
    const achats = (o: { centralPurchasing?: boolean; platformPoles?: string[] }) => categoriesFor([], ["achats", "stocks", "menus"], () => true, o).find((c) => c.code === "achats")!.entries.map((e) => e.href);
    const admin = achats({ centralPurchasing: true, platformPoles: ["achats"] });
    for (const h of ["/achats/catalogue", "/achats/receptions", "/achats/appareils", "/achats/commandes"]) expect(admin).not.toContain(h);
    expect(achats({ centralPurchasing: true })).toContain("/achats/catalogue"); // centrale avec restaurants (démonstration) : inchangé
  });

  it("RH & Planning : la ligne « RH » est tout en bas (porteur, 10/12/2026)", async () => {
    const { categoriesFor } = await import("@/lib/shell/categories");
    const rh = categoriesFor([], ["planning", "rh-suivi", "rh", "pointeuse"]).find((c) => c.code === "rh")!;
    expect(rh.entries.map((e) => e.href)).toEqual(["/planning", "/equipe", "/pointeuse", "/rh"]);
  });

  it("compte ALTAIR (v0.330) : chaque catégorie supervise tous les clients, sans planning ni « Nouveau salarié » à lui", async () => {
    const { categoriesFor } = await import("@/lib/shell/categories");
    const mods = ["accueil", "haccp", "planning", "rh", "pointeuse", "achats", "stocks", "menus", "ma-carte", "affichage", "finance", "administration"];
    const all = categoriesFor([], mods, () => true, { centralPurchasing: true, platformPoles: ["haccp", "rh", "achats", "marketing"], platformAdmin: true });
    const by = Object.fromEntries(all.map((c) => [c.code, c.entries.map((e) => e.href)]));
    expect(Object.keys(by)).toEqual(["haccp", "rh", "achats", "marketing", "reglages"]);
    expect(by.haccp).toEqual(["/plateforme/haccp", "/plateforme/haccp/releves", "/plateforme/haccp/actions"]);
    expect(by.rh).toEqual(["/plateforme/plannings", "/plateforme/salaries", "/plateforme/pointages", "/plateforme/contrats"]);
    expect(by.marketing).toEqual(["/plateforme/marketing", "/plateforme/marketing/avis", "/plateforme/affichage"]);
    for (const h of ["/planning", "/equipe", "/equipe/nouveau", "/haccp", "/achats/catalogue"]) expect(Object.values(by).flat()).not.toContain(h);
    // Membre du pôle RH : sa seule catégorie de module, sans les fonds d'affiche.
    const rh = categoriesFor([], mods, () => true, { platformPoles: ["rh"] });
    expect(rh.map((c) => c.code)).toEqual(["rh", "reglages"]);
    // Restaurant client (aucun pôle) : menu habituel.
    expect(categoriesFor([], mods, () => true, { platformPoles: [] }).find((c) => c.code === "rh")!.entries[0]!.href).toBe("/planning");
  });
});
