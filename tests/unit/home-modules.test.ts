import { describe, expect, it } from "vitest";
import { ROLES, hasPermission, type AccessContext, type Role } from "@/lib/auth/permissions";
import { homeModules } from "@/lib/home/modules";
import { PACK_CODES, viewFor } from "@/lib/modules/packs";
import { categoriesFor } from "@/lib/shell/categories";
import { navigationFor } from "@/lib/shell/navigation";

// Audit 360°, chantier 08, tour 44 (C08-158) : l'accueil et le menu disent la même chose des modules.
const ctxOf = (role: Role): AccessContext => ({ userId: "u", organizationId: "o", role, establishmentIds: null });
const menuOf = (ctx: AccessContext) => {
  const nav = navigationFor(ctx, { hasEmployee: false, view: viewFor([...PACK_CODES]) });
  return Object.fromEntries(categoriesFor(nav.personal, nav.modules, () => true, {}).map((c) => [c.code, c.href]));
};

const RIGHTS = [
  ["HACCP", "haccp.view"],
  ["RH & Planning", "team.view"],
  ["Achats", "purchases.view"],
  ["Marketing", "marketing.view"],
  ["Marketing", "reviews.view"],
  ["Finance", "finance.view"],
] as const;

describe("accueil « Mes modules »", () => {
  it("chaque rôle qui voit l'accueil : même page que le menu, et aucun module permis annoncé fermé", () => {
    const roles = ROLES.filter((r) => hasPermission(ctxOf(r), "dashboard.view"));
    expect(roles.length).toBeGreaterThan(3);
    for (const role of roles) {
      const ctx = ctxOf(role);
      const menu = menuOf(ctx);
      const { open, closed } = homeModules(PACK_CODES, PACK_CODES, menu);
      for (const o of open) expect(o.href, `${role} : ${o.p.label}`).toBe(menu[o.p.code]);
      // Un droit de consultation veut dire que le module est ouvert : l'accueil ne l'annonce jamais fermé.
      for (const [label, right] of RIGHTS)
        if (hasPermission(ctx, right)) expect(closed, `${role} : ${label}`).not.toContain(label);
      expect(open.length + closed.length).toBe(PACK_CODES.length);
    }
  });
  it("chef : Marketing mène aux réservations, qu'il peut ouvrir (C16-234) ; Finance est nommé fermé", () => {
    const { open, closed } = homeModules(PACK_CODES, PACK_CODES, menuOf(ctxOf("chef")));
    expect(open.find((o) => o.p.code === "marketing")?.href).toBe("/reservations-google");
    expect(closed).toEqual(["Finance"]);
  });
  it("seuls les modules du compte sont lus, dans l'ordre du menu", () => {
    const { open, closed } = homeModules(["achats", "haccp"], ["haccp", "rh", "achats"], menuOf(ctxOf("owner")));
    expect(open.map((o) => o.p.code)).toEqual(["haccp", "achats"]);
    expect(closed).toEqual([]);
  });
});
