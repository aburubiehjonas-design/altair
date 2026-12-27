import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DROITS_EN_PLUS, droitManquant, droitsEnPlus, sansPagesRefusees } from "@/lib/auth/droits-des-pages";
import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import {
  effectivePermissions,
  hasPermission,
  ROLE_PERMISSIONS,
  type Permission,
  type Role,
} from "@/lib/auth/permissions";
import { searchPages } from "@/lib/search/pages";
import { categoriesFor } from "@/lib/shell/categories";
import { landingFor, navigationFor } from "@/lib/shell/navigation";
import { quickActionsFor } from "@/lib/shell/quick-actions";
import { canSeeHomeFigures } from "@/lib/services/steering/home-figures";

const compte = (role: Role, sans: Permission[]) => ({
  userId: "u",
  organizationId: "o",
  role,
  establishmentIds: null,
  permissions: effectivePermissions(role, [], sans),
});
const source = (page: string) => {
  const f = join(process.cwd(), "src/app/(app)", page, "page.tsx");
  expect(existsSync(f), page).toBe(true);
  return readFileSync(f, "utf8");
};

describe("pages qui demandent un droit de plus que leur contrôle d'entrée (C08-226)", () => {
  it.each(Object.keys(DROITS_EN_PLUS))("%s existe", (page) => void source(page));

  it("aucun rôle fourni par ALTAIR ne perd une page qu'il ouvrait", () => {
    const perdues: string[] = [];
    for (const page of Object.keys(DROITS_EN_PLUS)) {
      const entree = /requirePage\("([a-z.]+)"/.exec(source(page))?.[1] as Permission | undefined;
      if (!entree) continue;
      for (const role of Object.keys(ROLE_PERMISSIONS) as Role[])
        if (hasPermission(role, entree) && droitManquant(role, page)) perdues.push(`${role} ${page}`);
    }
    // L'onglet « Avis Facebook » était déjà fermé à ces deux rôles par la mise en page du module Facebook.
    expect(perdues).toEqual(["accountant /facebook/avis", "controller /facebook/avis"]);
  });

  it("nomme le droit qui manque, paramètres et ancre ignorés", () => {
    const c = compte("director", ["expenses.view"]);
    expect(droitManquant(c, "/finance/budget?e=1#mois")).toBe("expenses.view");
    expect(droitManquant(c, "/finance/abonnements")).toBeNull();
    expect(droitManquant("owner", "/finance/budget")).toBeNull();
  });

  it("une fiche technique se lit sans le stock, et une adresse piégée ne donne aucun droit à vérifier", () => {
    expect(droitsEnPlus("/menus/ee8abb06-5d8e-43df-9431-a9c7c897ce2c")).toEqual([]);
    expect(droitsEnPlus("/menus/nouvelle")).toEqual(["stock.view"]);
    expect(droitsEnPlus("constructor")).toEqual([]);
  });

  it("le menu, l'arrivée, les raccourcis, les liens et la recherche ne proposent plus ces pages", () => {
    const c = compte("director", ["expenses.view", "stock.view"]);
    const nav = navigationFor(c, { hasEmployee: false });
    expect(nav.modules).not.toContain("mon-argent");
    expect(nav.modules).toContain("a-payer");
    const menu = sansPagesRefusees(c, categoriesFor(nav.personal, nav.modules));
    const liens = menu.flatMap((x) => [
      x.href,
      ...x.entries.flatMap((e) => [e.href, ...(e.children ?? []).map((y) => y.href)]),
    ]);
    expect(liens.length).toBeGreaterThan(10);
    expect(liens.filter((h) => droitManquant(c, h))).toEqual([]);
    expect(quickActionsFor(c, null).map((a) => a.href)).not.toContain("/achats/catalogue");
    expect(lienOuvrable(c, "/finance/budget?e=1")).toBeNull();
    const pages = (x: typeof c, q: string) =>
      (searchPages(menu, q, (p) => hasPermission(x, p as Permission))?.items ?? []).map((i) => i.href);
    expect(pages(c, "prévisions")).not.toContain("/finance/previsions");
    const entier = compte("director", []);
    const complet = categoriesFor([], navigationFor(entier, { hasEmployee: false }).modules);
    expect(
      (searchPages(complet, "prévisions", (p) => hasPermission(entier, p as Permission))?.items ?? []).map(
        (i) => i.href,
      ),
    ).toContain("/finance/previsions");
    expect(landingFor(compte("purchasing", ["stock.view"]), { hasEmployee: false })).not.toBe("/achats/accueil");
  });

  it("une catégorie sans page ouverte disparaît, sinon son lien suit la première page restante", () => {
    const c = compte("director", ["expenses.view"]);
    const e = (href: string) => ({ href });
    expect(
      sansPagesRefusees(c, [
        { href: "/finance/budget", entries: [e("/finance/budget"), e("/finance/abonnements")] },
        { href: "/finance/budget", entries: [e("/finance/budget")] },
      ]),
    ).toEqual([{ href: "/finance/abonnements", entries: [e("/finance/abonnements")] }]);
  });

  it("sans le droit de voir les dépenses, l'accueil ne calcule pas de chiffres au lieu d'annoncer une panne", () => {
    expect(canSeeHomeFigures(compte("director", []), ["finance"])).toBe(true);
    expect(canSeeHomeFigures(compte("director", ["expenses.view"]), ["finance"])).toBe(false);
  });
});
