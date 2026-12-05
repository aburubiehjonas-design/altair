import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROLES, hasPermission, type AccessContext, type Permission, type Role } from "@/lib/auth/permissions";
import { MENU_CATEGORIES, cleanFavorites, isActive, menuFor, modulesOutsideMenu, MAX_FAVORITES } from "@/lib/shell/menu";
import { navigationFor } from "@/lib/shell/navigation";
import { visibleModules } from "@/lib/modules/registry";

const ctxOf = (role: Role): AccessContext => ({ userId: "u", organizationId: "o", role, establishmentIds: null });

/** Droits exigés par la page d'un chemin (`requirePage` ou `requireAnyPage`). */
function pagePermissions(href: string): { all?: Permission; any?: Permission[] } | undefined {
  const clean = href.split("#")[0]!;
  const file = path.join("src/app/(app)", clean === "/" ? "" : clean.split("?")[0]!, "page.tsx");
  if (!existsSync(file)) return undefined;
  const src = readFileSync(file, "utf8");
  const any = src.match(/requireAnyPage\(\[([^\]]+)\]/);
  if (any) return { any: [...any[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1] as Permission) };
  const m = src.match(/requirePage\(\s*(?:"([^"]+)")?\s*\)/g);
  if (!m) return undefined;
  const last = m[m.length - 1]!.match(/"([^"]+)"/);
  return last ? { all: last[1] as Permission } : {};
}

describe("Menu par catégories (V2 § 2)", () => {
  it("chaque module du menu est rangé dans une catégorie, une seule fois", () => {
    expect(modulesOutsideMenu()).toEqual([]);
    const ids = MENU_CATEGORIES.flatMap((c) => c.entries.map((e) => e.id));
    expect(new Set(ids).size).toBe(ids.length);
    const mods = MENU_CATEGORIES.flatMap((c) => c.entries.map((e) => e.module).filter(Boolean));
    expect(new Set(mods).size).toBe(mods.length);
  });

  it("aucun rôle ne voit une entrée qui mène à « Accès refusé » ni une page inexistante", () => {
    for (const role of ROLES) {
      const ctx = ctxOf(role);
      const nav = navigationFor(ctx, { hasEmployee: true });
      for (const c of menuFor(ctx, { limited: nav.limited, personal: nav.personal })) {
        expect(c.items.length).toBeGreaterThan(0);
        for (const i of c.items) {
          const p = pagePermissions(i.href);
          expect(p, `${role} ${i.href}`).not.toBeUndefined();
          if (p?.all) expect(hasPermission(ctx, p.all), `${role} ${i.href}`).toBe(true);
          if (p?.any) expect(p.any.some((x) => hasPermission(ctx, x)), `${role} ${i.href}`).toBe(true);
        }
      }
    }
  });

  it("la direction a les sept catégories ; le chef ne voit ni résultat ni trésorerie", () => {
    expect(menuFor(ctxOf("owner")).map((c) => c.id)).toEqual(["pilotage", "finances", "rh", "exploitation", "commercial", "marketing", "administration"]);
    const chef = menuFor(ctxOf("chef"));
    expect(chef.map((c) => c.id)).toContain("exploitation");
    const ids = chef.flatMap((c) => c.items.map((i) => i.id));
    for (const id of ["resultat", "benefice", "banque", "objectifs"]) expect(ids).not.toContain(id);
  });

  it("une seule entrée est active par page (pages précises portées par leur propre entrée)", () => {
    const items = menuFor(ctxOf("owner")).flatMap((c) => c.items);
    const actives = (p: string) => items.filter((i) => isActive(i, p)).map((i) => i.id);
    expect(actives("/")).toEqual(["accueil"]);
    expect(actives("/stocks/inventaires/12")).toEqual(["inventaires"]);
    expect(actives("/stocks/produits")).toEqual(["stocks"]);
    expect(actives("/pointeuse/paie")).toEqual(["paie"]);
    expect(actives("/ventes/challenges")).toEqual(["challenges"]);
    expect(actives("/reputation/google")).toEqual(["google"]);
    expect(actives("/administration/journal")).toEqual(["securite"]);
    expect(actives("/finance/simulations")).toEqual(["previsions"]);
  });

  it("une entrée n'est proposée que si son module est au registre (Flash apparaît quand il est livré)", () => {
    const ids = menuFor(ctxOf("owner")).flatMap((c) => c.items.map((i) => i.id));
    expect(ids.includes("flash")).toBe(visibleModules().some((m) => m.slug === "flash"));
  });

  it("favoris : identifiants connus, sans doublon, plafonnés", () => {
    expect(cleanFavorites(["stocks", "stocks", "inconnu", 3, "planning"])).toEqual(["stocks", "planning"]);
    expect(cleanFavorites("x")).toEqual([]);
    const many = MENU_CATEGORIES.flatMap((c) => c.entries.map((e) => e.id));
    expect(cleanFavorites(many)).toHaveLength(MAX_FAVORITES);
  });
});
