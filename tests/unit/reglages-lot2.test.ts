import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { categoriesFor, categoryOfPath, activeEntry, reglagesEntries } from "@/lib/shell/categories";
import { MODULE_SETTINGS, moduleSettingsFor } from "@/lib/shell/module-settings";
import { reglagesTabs } from "@/components/shell/tab-bar";
import { MODULES } from "@/lib/modules/registry";
import { existsSync } from "node:fs";

// Audit Réglages, lot 2 (17/12/2026) : un vrai menu Réglages.
describe("RG-09 : menu Réglages en entrées claires", () => {
  it("6 entrées pour qui a tous les droits, dans l'ordre", () => {
    expect(reglagesEntries({ members: true, journal: true }).map((e) => e.label)).toEqual([
      "Mon compte",
      "Mes restaurants",
      "Équipe et accès",
      "Connexions",
      "Modules",
      "Journal et données",
    ]);
    expect(reglagesEntries({ members: false, journal: false }).map((e) => e.href)).toEqual([
      "/profil",
      "/administration",
      "/administration/connexions",
      "/administration/modules",
    ]);
  });

  it("l'entrée Administration du registre devient ces entrées, et chaque page allume la bonne", () => {
    const cats = categoriesFor([], ["haccp", "administration"], () => true, {
      reglages: { members: true, journal: true },
    });
    const r = cats.find((c) => c.code === "reglages")!;
    expect(r.entries.map((e) => e.href)).not.toContain(undefined);
    expect(r.href).toBe("/profil");
    expect(activeEntry("/administration/etablissements/x", cats)?.href).toBe("/administration");
    expect(activeEntry("/administration/membres/x", cats)?.href).toBe("/administration/membres");
    expect(activeEntry("/administration/donnees/conservation", cats)?.href).toBe("/administration/journal");
    // Fermer le compte s'ouvre depuis Mon compte et y revient (C18-071).
    expect(activeEntry("/administration/fermer", cats)?.href).toBe("/profil");
    expect(categoryOfPath("/profil", cats)).toBe("reglages");
  });

  it("Abonnement : visible seulement pour le propriétaire du compte (jamais par défaut)", () => {
    const hrefs = (billing: boolean) => reglagesEntries({ members: true, journal: true, billing }).map((e) => e.href);
    expect(hrefs(true)).toContain("/administration/abonnement");
    expect(hrefs(false)).not.toContain("/administration/abonnement");
  });

  it("chaque entrée mène à une page qui existe", () => {
    for (const e of reglagesEntries({ members: true, journal: true }))
      expect(existsSync(`src/app/(app)${e.href}/page.tsx`), e.href).toBe(true);
  });
});

describe("RG-09b : Réglages des modules", () => {
  it("chaque lien vise une page existante d'un module du registre", () => {
    const slugs = new Set(MODULES.map((m) => m.slug));
    for (const c of MODULE_SETTINGS) {
      expect(slugs.has(c.module), c.module).toBe(true);
      for (const l of c.links) expect(existsSync(`src/app/(app)${l.href}/page.tsx`), l.href).toBe(true);
    }
  });
  it("seulement les modules ouverts et les liens permis", () => {
    const cards = moduleSettingsFor(
      (s) => s === "haccp",
      (p) => p === "haccp.view",
    );
    expect(cards.map((c) => c.module)).toEqual(["haccp"]);
    expect(cards[0]!.links.map((l) => l.href)).toEqual(["/haccp/equipements", "/haccp/parametres"]);
    expect(
      moduleSettingsFor(
        () => true,
        () => false,
      ),
    ).toEqual([]);
  });
});

describe("barre du bas Réglages (téléphone)", () => {
  it("Restaurants, Accès, Mon compte, Alertes ; le Journal sans gestion des membres", () => {
    expect(reglagesTabs("/administration/membres", { admin: true, members: true, journal: true })).toEqual([
      "/administration",
      "/administration/membres",
      "/profil",
      "/notifications/preferences",
    ]);
    expect(reglagesTabs("/administration", { admin: true, members: false, journal: true })).toEqual([
      "/administration",
      "/administration/journal",
      "/profil",
      "/notifications/preferences",
    ]);
  });
});

describe("Menu Administratif (audit 360° C07-028)", () => {
  const pannes = (maintenance?: boolean) =>
    categoriesFor([], ["administratif"], () => true, { maintenance })
      .flatMap((c) => c.entries)
      .some((e) => e.href === "/administratif/pannes");
  it("« Pannes et entretien » n'est proposé qu'avec son droit", () => {
    expect(pannes(false)).toBe(false);
    expect(pannes(true)).toBe(true);
  });
});

it("« Paramètres HACCP » mène à tout ce que Réglages › Modules annonce (C07-208)", () => {
  const page = readFileSync("src/app/(app)/haccp/parametres/page.tsx", "utf8");
  // Le plan de nettoyage et les listes ne se voyaient pas depuis les réglages.
  for (const href of ["/haccp/nettoyage/plan", "/haccp/checklists", "/haccp/etiquettes/conservation"])
    expect(page.slice(page.indexOf(": [\n"))).toContain(`"${href}"`);
});
