import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROLES, hasPermission, type AccessContext, type Permission, type Role } from "@/lib/auth/permissions";
import { visibleModules } from "@/lib/modules/registry";
import { STORE_APPS } from "@/lib/pwa/store-apps";
import { otherToolsHref } from "@/lib/team/my-space";
import {
  MODULE_ENTRY,
  PERSONAL_ENTRIES,
  TAB_ENTRY,
  canSearch,
  landingFor,
  navigationFor,
} from "@/lib/shell/navigation";
import { viewFor } from "@/lib/modules/packs";
import { permissionsForModuleRoles, type ModuleRoles } from "@/lib/auth/module-roles";
import { tabLabel } from "@/components/shell/tab-bar";
import { DASHBOARD_PRESETS } from "@/lib/dashboard/layouts";
import { JOB_PROFILES, profilePermissions } from "@/lib/auth/job-profiles";

/** Droit exigé par `requirePage` dans la page d'un chemin (null : page ouverte à tout compte connecté). */
function pagePermission(href: string): Permission | null | undefined {
  const file = path.join("src/app/(app)", href === "/" ? "" : href, "page.tsx");
  if (!existsSync(file)) return undefined;
  const m = readFileSync(file, "utf8").match(/requirePage\(\s*(?:"([^"]+)"|undefined)?\s*(?:,[^)]*)?\)/g);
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
        for (const slug of nav.modules)
          for (const p of MODULE_ENTRY[slug]!) expect(hasPermission(ctx, p), `${role} ${slug}`).toBe(true);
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
    expect(navigationFor(ctxOf("owner"), { hasEmployee: true }).personal).toEqual(
      expect.arrayContaining(["/moi", "/moi/pointer"]),
    );
    const kiosk = navigationFor(ctxOf("cuisine"), { hasEmployee: false });
    expect(kiosk.kiosk).toBe(true);
    expect(kiosk.personal).toEqual(expect.arrayContaining(["/haccp", "/pointeuse/borne", "/profil"]));
    expect(kiosk.personal).not.toContain("/moi");
  });

  it("onglets du téléphone selon la fonction choisie ou proposée", () => {
    expect(navigationFor(ctxOf("controller"), { hasEmployee: false }).tabs).toEqual([
      "/",
      "/finance/resultat",
      "/banque",
      "/stocks",
      "/stocks/inventaires",
    ]);
    expect(navigationFor(ctxOf("owner"), { hasEmployee: false, preset: "cuisine" }).tabs).toEqual([
      "/",
      "/stocks",
      "/stocks/inventaires",
      "/achats/commandes",
      "/haccp",
    ]);
    expect(navigationFor(ctxOf("staff"), { hasEmployee: true }).tabs).toEqual([
      "/moi",
      "/moi/pointer",
      "/moi/profil",
      "/haccp",
    ]);
  });

  it("chaque profil métier : aucun lien vers « Accès refusé » ; le profil paie a « Mon compte » sans être une borne", () => {
    for (const p of JOB_PROFILES) {
      const ctx: AccessContext = { ...ctxOf(p.role), permissions: new Set(profilePermissions(p)) };
      for (const hasEmployee of [true, false]) {
        const nav = navigationFor(ctx, { hasEmployee });
        for (const slug of nav.modules)
          for (const x of MODULE_ENTRY[slug]!) expect(hasPermission(ctx, x), `${p.code} ${slug}`).toBe(true);
        for (const href of [...nav.personal, ...nav.tabs]) {
          const need = pagePermission(href);
          if (need) expect(hasPermission(ctx, need), `${p.code} ${href}`).toBe(true);
        }
        expect(nav.tabs.length, p.code).toBeGreaterThanOrEqual(3);
      }
    }
    const paie = navigationFor(
      { ...ctxOf("rh"), permissions: new Set(profilePermissions(JOB_PROFILES.find((x) => x.code === "paie")!)) },
      { hasEmployee: false },
    );
    expect(paie.kiosk).toBe(false);
    expect(paie.personal).toContain("/profil");
    expect(paie.personal).not.toContain("/pointeuse/borne");
    expect(paie.modules).toEqual(expect.arrayContaining(["rh", "planning", "pointeuse"]));
  });

  it("page d'arrivée de chaque rôle et de chaque profil métier : toujours une page permise", () => {
    const subjects: [string, AccessContext][] = [
      ...ROLES.map((r): [string, AccessContext] => [r, ctxOf(r)]),
      ...JOB_PROFILES.map((p): [string, AccessContext] => [
        p.code,
        { ...ctxOf(p.role), permissions: new Set(profilePermissions(p)) },
      ]),
    ];
    for (const [name, ctx] of subjects)
      for (const hasEmployee of [true, false]) {
        const to = landingFor(ctx, { hasEmployee });
        const need = pagePermission(to);
        expect(need, `${name} → ${to}`).not.toBeUndefined();
        if (need) expect(hasPermission(ctx, need), `${name} → ${to}`).toBe(true);
      }
    expect(
      landingFor(
        { ...ctxOf("rh"), permissions: new Set(profilePermissions(JOB_PROFILES.find((x) => x.code === "paie")!)) },
        { hasEmployee: false },
      ),
    ).toBe("/equipe");
  });

  it("rôle « RH et planning » : arrive sur Équipe, avec ou sans fiche salarié (audit UX A1)", () => {
    for (const hasEmployee of [true, false]) expect(landingFor(ctxOf("rh"), { hasEmployee })).toBe("/equipe");
    expect(otherToolsHref(ctxOf("rh"))).toBe("/equipe");
    // Appli PLANNING des stores : le lien n'apparaît que s'il ouvre une page de l'appli.
    const planning = STORE_APPS.find((a) => a.code === "planning")!;
    expect(otherToolsHref(ctxOf("rh"), planning)).toBe("/equipe");
    expect(otherToolsHref(ctxOf("staff"))).not.toBeNull();
    expect(otherToolsHref(ctxOf("staff"), planning)).toBeNull();
    expect(landingFor(ctxOf("staff"), { hasEmployee: false })).toBe("/moi");
  });

  it("rôle complet « Achats » : arrive sur l'accueil Achats, jamais sur un espace salarié vide (audit rôles RO-02)", () => {
    for (const hasEmployee of [true, false])
      expect(landingFor(ctxOf("purchasing"), { hasEmployee })).toBe("/achats/accueil");
  });

  it("rôles par module : chacun arrive sur la page de son module, la RH n'est pas prise pour une borne (C08-076, 077, 079)", () => {
    const seul = (roles: ModuleRoles): AccessContext => ({
      ...ctxOf("module"),
      permissions: new Set(permissionsForModuleRoles(roles)),
    });
    const attendu = {
      haccp: "/haccp",
      rh: "/equipe",
      achats: "/achats/accueil",
      marketing: "/marketing-aujourdhui",
      finance: "/finance/mon-argent",
    } as const;
    for (const niveau of ["lecture", "modification"] as const)
      for (const [code, page] of Object.entries(attendu)) {
        const ctx = seul({ [code]: niveau });
        const opts = { hasEmployee: false, view: viewFor(["haccp", "rh", "achats", "marketing", "finance"]) };
        expect(landingFor(ctx, opts), `${code} ${niveau}`).toBe(page);
        const nav = navigationFor(ctx, opts);
        expect(nav.kiosk, `${code} ${niveau}`).toBe(false);
        expect(nav.search, `${code} ${niveau}`).toBe(true);
        for (const href of nav.tabs) {
          const need = pagePermission(href);
          if (need) expect(hasPermission(ctx, need), `${code} ${niveau} ${href}`).toBe(true);
        }
      }
    expect(navigationFor(seul({ finance: "lecture" }), { hasEmployee: false }).tabs.slice(0, 4)).toEqual([
      "/finance/mon-argent",
      "/finance/factures",
      "/finance/a-payer",
      "/banque",
    ]);
  });

  it("la recherche est ouverte à qui gère quelque chose, jamais au salarié ni au compte partagé de la cuisine (C08-078)", () => {
    const fermee: Role[] = ["staff", "cuisine", "module"];
    for (const role of ROLES) expect(canSearch(ctxOf(role)), role).toBe(!fermee.includes(role));
    const planning: AccessContext = { ...ctxOf("staff"), permissions: new Set<Permission>(["self.view"]) };
    expect(canSearch(planning)).toBe(false);
  });

  it("compte Cuisine sans la borne : au moins trois onglets", () => {
    const perms = new Set(
      profilePermissions({ code: "x", label: "x", role: "cuisine", add: [], remove: ["clock.kiosk"], hint: "" }),
    );
    expect(
      navigationFor({ ...ctxOf("cuisine"), permissions: perms }, { hasEmployee: false }).tabs.length,
    ).toBeGreaterThanOrEqual(3);
  });
});

describe("Chaque restaurant gère seul ses achats (v0.336)", () => {
  it("client : Fournisseurs, Mercuriales, Meilleur prix, Réglages et fiches produit ouverts", async () => {
    const { purchasingEntries } = await import("@/lib/shell/categories");
    const { isCentralPurchasing, isCentralPurchasingPath, BASE_ACHATS_ACTIVE } =
      await import("@/lib/purchasing/central");
    const all = ["achats", "stocks", "menus"];
    const client = purchasingEntries(all, false).map((e) => e.href);
    // Audit Achats A-01 (14/12/2026) : 7 gestes + 2 réglages ; le reste en onglets de groupe.
    expect(client).toEqual([
      "/achats/accueil",
      "/achats/catalogue",
      "/achats/receptions",
      "/stocks/inventaires",
      "/menus",
      "/fournisseurs",
      "/achats/tableau-de-bord",
      "/achats/appareils",
      "/achats/reglages",
    ]);
    const { activeEntry } = await import("@/lib/shell/categories");
    const cats = [
      {
        code: "achats" as const,
        label: "Achats",
        icon: "x",
        href: "/achats/accueil",
        entries: purchasingEntries(all, false),
      },
    ];
    for (const [path, href] of [
      ["/achats/accueil", "/achats/accueil"],
      ["/stocks/pertes", "/stocks/inventaires"],
      ["/achats/mercuriales", "/fournisseurs"],
      ["/achats/prix/abc", "/fournisseurs"],
      ["/achats/prix/hausses", "/achats/tableau-de-bord"],
      ["/achats/controle", "/achats/tableau-de-bord"],
      ["/achats/commandes/1", "/achats/tableau-de-bord"],
    ] as const)
      expect(activeEntry(path, cats)?.href, path).toBe(href);
    // C03-031 : avec la base Achats visible, une facture ou un avoir reste dans Achats (le menu affichait « Accueil »).
    const central = [{ ...cats[0]!, entries: purchasingEntries(all, true) }];
    for (const path of ["/achats", "/achats/factures/nouvelle", "/achats/avoirs", "/achats/avoirs/abc"])
      expect(activeEntry(path, central)?.href, path).toBe("/achats");
    // C03-043 : même défaut sur les budgets d'achat, ouverts depuis le tableau de bord.
    expect(activeEntry("/achats/budgets", central)?.href).toBe("/achats/tableau-de-bord");
    expect(activeEntry("/achats/inconnu", central)).toBeNull();
    for (const h of [
      "/achats/controle",
      "/fournisseurs",
      "/fournisseurs/123",
      "/fournisseurs/123/tarifs",
      "/fournisseurs?vue=planning",
      "/achats/mercuriales",
      "/achats/prix/abc",
      "/achats/comparatif",
      "/achats/reglages",
      "/stocks/produits/1",
      "/stocks/produits/nouveau",
      "/achats/catalogue",
      "/achats/etablissements",
      "/stocks/inventaires/1",
      "/menus",
      "/stocks/pertes",
      "/stocks/ecarts",
      "/stocks/ratio-matiere",
      "/stocks/dates-limites",
      "/achats/tableau-de-bord",
    ])
      expect(isCentralPurchasingPath(h), h).toBe(false);
    for (const h of ["/achats", "/achats/factures/nouvelle", "/stocks", "/stocks/seuils", "/stocks/rotation"])
      expect(isCentralPurchasingPath(h), h).toBe(true);
    // v0.539 (ACH-02) : une page réservée conduit à la page la plus proche, jamais à « Page introuvable ».
    const { reservedPageFallback } = await import("@/lib/purchasing/central");
    expect(reservedPageFallback("/stocks/rotation?e=1")).toBe("/stocks/inventaires?reservee=1");
    expect(reservedPageFallback("/achats/factures/nouvelle")).toBe("/achats/avoirs?reservee=1");
    // C11-181 : « Voir les factures », « Voir le stock » ouvrent la page du restaurant, sans parler de page réservée.
    expect(reservedPageFallback("/achats")).toBe("/achats/accueil");
    expect(reservedPageFallback("/stocks?e=1")).toBe("/stocks/inventaires");
    expect(reservedPageFallback("/achats/factures?from=2026-12-01&to=2026-12-31", true)).toBe(
      "/finance/factures?from=2026-12-01&to=2026-12-31",
    );
    expect(reservedPageFallback("/achats/factures")).toBe("/achats/avoirs?reservee=1");
    expect(reservedPageFallback("/achats/factures/nouvelle", true)).toBe("/achats/avoirs?reservee=1");
    expect([
      isCentralPurchasing({ platformAdmin: false, platformPurchasing: false }),
      isCentralPurchasing({ platformAdmin: false, platformPurchasing: true }),
    ]).toEqual([false, true]);
    expect(BASE_ACHATS_ACTIVE).toBe(false);
    const ctx = { role: "purchasing" } as unknown as AccessContext;
    expect(navigationFor(ctx, { hasEmployee: false, centralPurchasing: false }).tabs).not.toContain("/stocks");
  });
  it("compte ALTAIR : plus de Base Achats ni de centrale d'achat dans le menu", async () => {
    const { categoriesFor } = await import("@/lib/shell/categories");
    const achats = (o: { centralPurchasing?: boolean }) =>
      categoriesFor([], ["achats", "stocks", "menus"], () => true, o)
        .find((c) => c.code === "achats")!
        .entries.map((e) => e.href);
    for (const h of ["/plateforme/achats", "/plateforme/commandes"])
      expect(achats({ centralPurchasing: true })).not.toContain(h);
    expect(achats({ centralPurchasing: true })).toContain("/achats/catalogue");
  });

  it("RH & Planning : la ligne « RH » est tout en bas (porteur, 10/12/2026)", async () => {
    const { categoriesFor } = await import("@/lib/shell/categories");
    const rh = categoriesFor([], ["planning", "rh-suivi", "rh", "pointeuse"]).find((c) => c.code === "rh")!;
    expect(rh.entries.map((e) => e.href)).toEqual(["/planning", "/equipe", "/pointeuse", "/rh"]);
  });

  it("compte ALTAIR du fondateur (audit admin v0.525) : ni pages de restaurant ni suivi des clients, seulement Réglages", async () => {
    const { categoriesFor } = await import("@/lib/shell/categories");
    const mods = [
      "accueil",
      "haccp",
      "planning",
      "rh",
      "pointeuse",
      "achats",
      "stocks",
      "menus",
      "mes-fichiers",
      "finance",
      "administration",
    ];
    const all = categoriesFor([], mods, () => true, { centralPurchasing: true, platformConsole: true });
    expect(all.map((c) => c.code)).toEqual(["reglages"]);
    for (const h of all.flatMap((c) => c.entries.map((e) => e.href))) expect(h.startsWith("/plateforme/")).toBe(false);
    // Restaurant client : menu habituel.
    expect(categoriesFor([], mods, () => true, {}).find((c) => c.code === "rh")!.entries[0]!.href).toBe("/planning");
  });
});
