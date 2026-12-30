import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { ROLES, ROLE_PERMISSIONS, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { PACK_CODES, pathHidden, viewFor } from "@/lib/modules/packs";
import { isCentralPurchasingPath } from "@/lib/purchasing/central";
import { categoriesFor, type NavCategory } from "@/lib/shell/categories";
import { navigationFor } from "@/lib/shell/navigation";
import { searchSettings, settingsFor, withSettings } from "@/lib/shell/settings-index";
import { MODULE_PAGES, searchKey, searchPages } from "@/lib/search/pages";
import { SUB_PAGES, subPagesOf } from "@/lib/search/sub-pages";

/** Audit 360° chantier 08, tour 17 : 110 des 244 pages ne se trouvaient pas en tapant leur propre titre. */

const APP = "src/app/(app)";
const source = (href: string) => readFileSync(`${APP}${href}/page.tsx`, "utf8");
const subs = Object.values(SUB_PAGES).flat();

/** Pages volontairement absentes de la recherche, avec la raison. */
const LEFT_OUT: Record<string, string> = {
  "/recherche": "la recherche elle-même",
  "/rh/entretiens": "rubrique fermée à la demande du porteur (15/12/2026), renvoie au suivi RH",
  "/idees": "même page que /ialtair",
  "/administration/jours":
    "réglage « Jours de fermeture », proposé seulement sans le module HACCP (sinon Heures et rappels HACCP)",
  "/produits/credits": "mentions des photos, liées depuis les produits",
  "/rh/masse-salariale": "même sujet que /finance/masse-salariale, onglet du planning",
  "/planning/bande-heures": "même sujet que /rh/bande-heures",
  "/ventes/tickets/detail": "un ticket précis, trouvé par son numéro",
  "/connect": "masquée, remplacée par Connexions",
  "/connect/comptes": "masquée, remplacée par Connexions",
  "/equipe/employeur": "même contenu que l'onglet Employeur, proposé dans les réglages",
  "/achats/factures": "ancienne adresse, renvoie vers les avoirs",
  "/stocks/produits": "ancienne adresse, renvoie vers les mercuriales",
  "/reseaux-sociaux/nouveau": "ancienne adresse, renvoie vers Instagram",
  "/finance": "masquée, remplacée par Mon argent",
  "/pointeuse/codes": "masquée, les codes ont été retirés",
  "/nouveautes": "réservée à l'administration ALTAIR",
  "/tablettes": "écran des tablettes reliées",
  "/moi": "espace du salarié, dans ses onglets",
  "/moi/equipe": "espace du salarié, dans ses onglets",
  "/moi/pointer": "espace du salarié, dans ses onglets",
  "/moi/profil": "espace du salarié, dans ses onglets",
};

function menuOf(permissions: ReadonlySet<Permission>, packs: readonly string[], central: boolean): NavCategory[] {
  const ctx = {
    userId: "u",
    organizationId: "o",
    role: "manager",
    permissions,
    establishmentIds: null,
  } as unknown as AccessContext;
  const nav = navigationFor(ctx, { hasEmployee: false, view: viewFor(packs), centralPurchasing: central });
  return categoriesFor(nav.personal, nav.modules, () => true, {
    centralPurchasing: central,
    purchasingManage: permissions.has("purchases.manage"),
    maintenance: permissions.has("maintenance.view"),
    reglages: { members: true, journal: true, billing: true },
  });
}
const everything = new Set(Object.values(ROLE_PERMISSIONS).flat());
const fullMenu = menuOf(everything, PACK_CODES, true);

function staticPages(dir = ""): string[] {
  return readdirSync(`${APP}${dir}`, { withFileTypes: true }).flatMap((d) => {
    if (!d.isDirectory() || d.name.startsWith("[")) return [];
    const href = `${dir}/${d.name}`;
    return [...(existsSync(`${APP}${href}/page.tsx`) ? [href] : []), ...staticPages(href)];
  });
}

describe("toutes les pages se trouvent par la recherche", () => {
  it("chaque page est dans le menu, dans la recherche, ou écartée avec sa raison", () => {
    const known = new Set([
      ...fullMenu.flatMap((c) => c.entries.flatMap((e) => [e.href, ...(e.children ?? []).map((x) => x.href)])),
      ...Object.values(MODULE_PAGES).flatMap((l) => l.map((p) => p.href)),
      ...settingsFor(
        () => true,
        () => true,
        { console: false, owner: true },
      ).map((s) => s.href.split(/[?#]/)[0]!),
      ...subs.map((p) => p.href),
      ...Object.keys(LEFT_OUT),
    ]);
    const missing = staticPages().filter(
      // Une ancienne adresse qui ne fait que renvoyer ailleurs n'a pas de contenu à trouver ; la console ALTAIR est à part.
      (h) => !h.startsWith("/plateforme") && !known.has(h) && /requirePage\(/.test(source(h)),
    );
    expect(missing, "ajoutez ces pages à src/lib/search/sub-pages.ts").toEqual([]);
  });

  it("chaque page ajoutée existe et demande exactement le droit annoncé", () => {
    for (const p of subs) {
      const guard = /requirePage\("([^"]+)"\)/.exec(source(p.href))?.[1];
      if (guard) expect(p.permission, p.href).toBe(guard);
    }
    expect(new Set(subs.map((p) => p.href)).size).toBe(subs.length);
    expect(new Set(subs.map((p) => searchKey(p.label))).size).toBe(subs.length);
  });

  it("le titre exact ouvre la page en premier", () => {
    for (const p of subs) {
      const first = searchPages(fullMenu, p.label, () => true)?.items[0]?.href.split("?")[0];
      expect(first, p.label).toBe(p.href);
    }
  });

  it.each([
    ["seuil de stock", "/stocks/seuils"],
    ["avoir", "/achats/avoirs"],
    ["ticket de caisse", "/ventes/tickets"],
    ["mots-clés", "/referencement/mots-cles"],
    ["périmé", "/stocks/dates-limites"],
    ["clôturer un mois", "/finance/clotures"],
    ["semaine type", "/planning/modeles"],
    ["contrôles", "/administratif/controles"],
    ["où est mon kbis", "/administratif/documents"],
    ["avis négatifs", "/reputation"],
    ["mauvais avis", "/reputation"],
    ["couverts", "/ventes/analyse"],
    ["espèces", "/ventes/historique"],
    ["iban", "/banque/comptes"],
    ["météo", "/planning"],
    ["nettoyer", "/haccp/nettoyage"],
    ["story", "/instagram/programmer"],
    ["code-barres", "/stocks/produits/nouveau"],
    ["comment ajouter un salarié", "/equipe/nouveau"],
  ])("« %s » propose sa page", (q, href) =>
    expect(searchPages(fullMenu, q, () => true)?.items.map((i) => i.href)).toContain(href),
  );

  it("un réglage tapé par son titre passe devant les pages qui lui ressemblent", () => {
    const settings = settingsFor(
      () => true,
      () => true,
      { console: false, owner: true },
    );
    const groups = (q: string) =>
      withSettings(
        searchPages(fullMenu, q, () => true),
        searchSettings(settings, q),
        [],
      );
    expect(groups("Mon compte")[0]!.items[0]!.href).toBe("/profil");
    expect(groups("Mes restaurants")[0]!.items[0]!.href).toBe("/administration");
    expect(searchPages(fullMenu, "Objectif et analyses", () => true)?.items[0]?.href).toBe("/administratif/objectif");
  });

  it("une page du menu garde sa place devant les pages ajoutées", () => {
    const first = (q: string) => searchPages(fullMenu, q, () => true)?.items[0]?.href;
    expect(first("horaires")).toBe("/planning");
    expect(first("facture")).toBe("/finance/factures");
    expect(first("congés")).toBe("/rh/conges");
    expect(first("budget")).toBe("/finance/budget");
  });

  it("jamais une page masquée, réservée ou refusée, quels que soient l'abonnement et le rôle", () => {
    const subsets = Array.from({ length: 2 ** PACK_CODES.length }, (_, n) =>
      PACK_CODES.filter((_c, i) => n & (1 << i)),
    );
    for (const role of ROLES)
      for (const packs of subsets) {
        const rights = new Set(ROLE_PERMISSIONS[role]);
        for (const c of menuOf(rights, packs, false))
          for (const p of subPagesOf(c, (x) => rights.has(x as Permission))) {
            expect(pathHidden(p.href, viewFor(packs)), `${role} ${packs.join("+")} ${p.href}`).toBe(false);
            expect(isCentralPurchasingPath(p.href), p.href).toBe(false);
          }
      }
    expect(
      subPagesOf(
        fullMenu.find((c) => c.code === "achats")!,
        () => true,
      ).map((p) => p.href),
    ).toContain("/stocks/seuils");
    expect(
      subPagesOf(
        fullMenu.find((c) => c.code === "rh")!,
        (x) => x === "team.view",
      ).map((p) => p.href),
    ).not.toContain("/planning/signatures");
  });

  it("la page qui couvre le plus la phrase passe devant (C08-083)", () => {
    const first = (q: string) => searchPages(fullMenu, q, () => true)!.items.map((i) => i.href);
    expect(first("plat le plus vendu")[0]).toBe("/ventes/analyse");
    // Une ressemblance de lettres ne sort plus quand le mot existe : « story » n'est pas « app store ».
    expect(first("story")).not.toContain("/aide/applications");
  });

  it("« fermer le restaurant » propose les jours de fermeture avant « Fermer mon compte » (C08-084)", () => {
    const found = searchSettings(
      settingsFor(
        () => true,
        () => true,
        { owner: true },
      ),
      "fermer le restaurant",
    )!.items.map((i) => i.href);
    expect(found[0]).toBe("/haccp/heures");
  });

  it.each([
    ["mot de passe", "/profil"],
    ["embaucher quelqu'un", "/equipe/nouveau"],
    ["document unique", "/administratif/securite"],
    ["répondre aux avis", "/reputation"],
    ["rupture conventionnelle", "/equipe"],
    ["vitrine qui fuit", "/administratif/pannes"],
    ["poster une photo", "/instagram/programmer"],
    ["congés d'août", "/rh/conges"],
    ["retard", "/pointeuse"],
    ["primes", "/finance/masse-salariale"],
    // Tour 65 (C08-225) : mots du quotidien restés sans réponse, ou menant à une intoxication alimentaire pour « malade ».
    ["malade", "/rh/absences"],
    ["salarié absent", "/rh/absences"],
    ["remplacer quelqu'un", "/planning"],
    ["copier la semaine", "/planning"],
    ["attestation employeur", "/equipe"],
    ["ouvert dimanche", "/haccp/heures"],
    ["découvert", "/banque"],
    ["avoir fournisseur", "/achats/avoirs"],
    ["contacter", "/aide"],
    // Tour 75 (C08-236) : seule l'aide répondait, pas la page où le geste se fait.
    ["secouriste", "/administratif/securite"],
    ["pdf en word", "/altair-pdf"],
    ["compresser", "/altair-pdf"],
    ["dératiseur", "/haccp/nuisibles"],
    ["coefficient", "/menus"],
    ["badge oublié", "/pointeuse"],
    ["avenant", "/equipe"],
  ])("tours 26 et 28 : « %s » ouvre %s en premier", (q, href) => {
    const settings = settingsFor(
      () => true,
      () => true,
      { console: false, owner: true },
    );
    const groups = withSettings(
      searchPages(fullMenu, q, () => true),
      searchSettings(settings, q),
      [],
    );
    expect(groups[0]?.items[0]?.href).toBe(href);
  });

  it.each([
    ["passer une commande", "/achats/catalogue"],
    ["échéancier", "/banque"],
    ["payer la tva", "/banque"],
    ["relevé de compte", "/banque"],
    ["rapprochement bancaire", "/banque/mouvements"],
    ["point mort", "/finance/previsions"],
    ["compte de résultat", "/finance/mon-argent"],
    ["ca du jour", "/ventes"],
    ["emprunt", "/finance/comptable"],
    ["envoyer à mon comptable", "/rh/fin-de-mois"],
    ["avance sur salaire", "/rh/acomptes"],
    ["période d'essai", "/equipe"],
    ["prix qui augmentent", "/achats/prix/hausses"],
    ["photo du restaurant", "/reputation/photos"],
    ["carte des vins", "/menus"],
    ["sans gluten", "/menus/allergenes"],
    ["origine de la viande", "/haccp/tracabilite/lot"],
    ["bio-déchets", "/administratif/documents"],
    ["site internet", "/referencement/presence"],
  ])("tour 50 : « %s » ouvre %s en premier (C08-175)", (q, href) => {
    expect(searchPages(fullMenu, q, () => true)?.items[0]?.href).toBe(href);
  });

  it.each([
    ["clôturer l'année", "/finance/pre-bilan"],
    ["action refusée", "/haccp/actions-correctives"],
    ["action à refaire", "/haccp/actions-correctives"],
    ["verrouiller la paie", "/rh/fin-de-mois"],
    ["départ oublié", "/pointeuse"],
    ["proche aidant", "/equipe/demandes"],
    ["ebe", "/finance/comptable"],
  ])("tour 102 : « %s » ouvre %s en premier (C08-265)", (q, href) => {
    expect(searchPages(fullMenu, q, () => true)?.items[0]?.href).toBe(href);
  });

  it("un pluriel tapé est un mot fini : « congés » n'ouvre plus les congélateurs (tour 41)", () => {
    const hrefs = (q: string) => searchPages(fullMenu, q, () => true, 30)?.items.map((i) => i.href) ?? [];
    expect(hrefs("congés")).toContain("/rh/conges");
    expect(hrefs("congés").filter((h) => h.startsWith("/haccp"))).toEqual([]);
    expect(
      searchSettings(
        settingsFor(
          () => true,
          () => true,
        ),
        "congés",
      )?.items.map((i) => i.title) ?? [],
    ).not.toContain("Équipements");
    // Encore en train de taper « caisse » : le « s » final n'est pas un pluriel.
    expect(hrefs("cais")).toEqual(expect.arrayContaining(hrefs("caisse").slice(0, 1)));
  });
});

describe("abonnement ALTAIR (C08-178)", () => {
  it.each([
    "abonnement",
    "mon abonnement",
    "facture altair",
    "combien coûte altair",
    "période gratuite",
    "mandat sepa",
    "IBAN",
    "résilier",
  ])("« %s » propose la page Abonnement", (q) => {
    const found = searchPages(fullMenu, q, () => true, 6)?.items.map((i) => i.href) ?? [];
    expect(found).toContain("/administration/abonnement");
  });

  it("la recherche calcule le menu Réglages avec les mêmes droits que la colonne du menu", () => {
    const keys = (file: string) => {
      const block = /reglages: \{([^}]*)\}/.exec(readFileSync(`${APP}/${file}`, "utf8"))![1]!;
      return [...block.matchAll(/^\s*(\w+)[:,]/gm)].map((m) => m[1]).sort();
    };
    expect(keys("menu-categories.ts")).toEqual(keys("cadre-menu.ts"));
    expect(keys("cadre-menu.ts")).toContain("billing");
  });
});

describe("une lettre fausse dans un titre de plusieurs mots (C08-180)", () => {
  const swap = (w: string, k: number) => w.slice(0, k) + w[k + 1] + w[k] + w.slice(k + 2);
  const wrong: Record<string, (w: string, k: number) => string> = {
    oubliée: (w, k) => w.slice(0, k) + w.slice(k + 1),
    doublée: (w, k) => w.slice(0, k) + w[k] + w.slice(k),
    inversée: swap,
  };
  const labels = new Map(
    fullMenu.flatMap((c) => [...c.entries, ...subPagesOf(c, () => true)].map((e) => [e.href, e.label] as const)),
  );

  it.each(Object.keys(wrong))("lettre %s : la page reste dans les trois premières", (kind) => {
    const lost = [...labels].filter(([href, label]) => {
      const words = label.toLowerCase().split(" ");
      const long = words.reduce((a, b) => (b.length > a.length ? b : a));
      // Un mot à trait d'union compte pour deux, un seul mot suit une autre règle (`WEAK`).
      if (words.filter((w) => w.length >= 4).length < 2 || long.length < 6 || /[-'’]/.test(long)) return false;
      const q = words.map((w) => (w === long ? wrong[kind]!(w, Math.floor(w.length / 2)) : w)).join(" ");
      return !(searchPages(fullMenu, q, () => true)?.items ?? []).slice(0, 3).some((i) => i.href === href);
    });
    expect(lost).toEqual([]);
  });

  it.each([
    ["dosier haccp", "/haccp/dossier"],
    ["fichetechnique", "/menus"],
    ["plandenettoyage", "/haccp/nettoyage"],
    ["mon comte", "/profil"],
  ])("« %s » ouvre %s", (q, href) => {
    expect(searchPages(fullMenu, q, () => true)?.items.map((i) => i.href)[0]).toBe(href);
  });

  // C08-261 : une action tapée comme on la dit.
  it.each([
    ["poser des congés", "/equipe/demandes"],
    ["relire les avis", "/reputation"],
    ["réparer le four", "/administratif/pannes"],
    ["importer ma carte", "/menus/importer"],
    ["importer mes produits", "/fournisseurs/importer"],
    ["licencier un salarié", "/equipe"],
    ["décongeler de la viande", "/haccp/decongelation"],
  ])("« %s » ouvre %s", (q, href) => {
    expect(searchPages(fullMenu, q, () => true)?.items.map((i) => i.href)[0]).toBe(href);
  });

  it("un mot juste garde sa place : « facture altair » reste devant", () => {
    // C08-278 : une lettre fausse dans un petit mot d'une phrase courante.
    for (const [q, href] of [
      ["fin de cddd", "/equipe"],
      ["congé sanns solde", "/rh/absences"],
      ["objectif du mosi", "/administratif/objectif"],
      ["avis cleint", "/reputation"],
      // C08-281 : mot court qui finit par « s ».
      ["dvis", "/administratif/pannes"],
      ["clis", "/achats/receptions"],
      // Tour 131 : « compte courant » ouvrait l'aide sur les pannes.
      ["compte courant", "/banque"],
    ] as const)
      expect(searchPages(fullMenu, q, () => true)?.items[0]?.href, q).toBe(href);
    // C08-277 : mots de stage, d'impôts locaux et de groupes qui ne menaient à aucune page.
    for (const [q, href] of [
      ["convention de stage", "/equipe"],
      ["quelqu'un démissionne", "/equipe"],
      ["congé sans solde", "/rh/absences"],
      ["congé maternité", "/rh/absences"],
      ["taxe foncière", "/finance/charges-fixes"],
      ["leasing", "/finance/charges-fixes"],
      ["avoir reçu", "/achats/avoirs"],
      ["permis d'exploitation", "/administratif/documents"],
      ["privatisation", "/groupes"],
      ["sonde muette", "/haccp/sondes"],
      ["combien je gagne", "/finance/mon-argent"],
    ] as const)
      expect(searchPages(fullMenu, q, () => true)?.items[0]?.href, q).toBe(href);
    expect(
      searchPages(fullMenu, "inspecteur du travail", () => true)
        ?.items.slice(0, 2)
        .map((i) => i.href)
        .sort(),
    ).toEqual(["/administratif/controles", "/rh/controle"]);
    expect(searchPages(fullMenu, "facture altair", () => true)?.items[0]?.href).toBe("/administration/abonnement");
    expect(searchPages(fullMenu, "mon abonnement", () => true)?.items[0]?.href).toBe("/administration/abonnement");
    expect(searchPages(fullMenu, "ma facture altair", () => true)?.items[0]?.href).toBe("/administration/abonnement");
  });
});
