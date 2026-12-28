import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { permissionsForModuleRoles } from "@/lib/auth/module-roles";
import { lienOuvrable, PAGES_RESERVEES } from "@/lib/auth/lien-ouvrable";

describe("liens vers une page réservée", () => {
  it.each(PAGES_RESERVEES.filter((r) => !r.ou).map((r) => [r.page, r.droit] as const))(
    "%s exige bien %s",
    (page, droit) => {
      const f = join(process.cwd(), "src/app/(app)", page, "page.tsx");
      expect(existsSync(f)).toBe(true);
      expect(readFileSync(f, "utf8")).toContain(`requirePage("${droit}")`);
    },
  );
  it("une page qui accepte deux droits les nomme tous les deux, et son lien suit (C06-333)", () => {
    for (const r of PAGES_RESERVEES.filter((x) => x.ou)) {
      const code = readFileSync(join(process.cwd(), "src/app/(app)", r.page, "page.tsx"), "utf8");
      for (const droit of [r.droit, r.ou!]) expect(code, r.page).toContain(`hasPermission(s.ctx, "${droit}")`);
    }
    for (const role of ["owner", "rh", "chef", "viewer"] as const)
      expect(lienOuvrable(role, "/administratif/affichage"), role).toBe("/administratif/affichage");
    for (const role of ["staff", "cuisine", "purchasing"] as const)
      expect(lienOuvrable(role, "/administratif/affichage"), role).toBeNull();
  });
  it("garde l'adresse quand le compte ouvre la page", () => {
    expect(lienOuvrable("owner", "/pointeuse/emargement?e=1&d=2026-12-24")).toBe(
      "/pointeuse/emargement?e=1&d=2026-12-24",
    );
    expect(lienOuvrable("viewer", "/achats/commandes?e=1")).toBe("/achats/commandes?e=1");
  });
  it("passe à la page de lecture, avec le même établissement", () => {
    expect(lienOuvrable("accountant", "/pointeuse/emargement?e=1")).toBe("/rh/presence?e=1");
    expect(lienOuvrable("viewer", "/haccp/releves?e=1")).toBe("/haccp/temperatures?e=1");
  });
  it("ne propose rien quand aucune page ne s'ouvre", () => {
    expect(lienOuvrable({ role: "viewer", permissions: new Set() }, "/pointeuse/emargement?e=1")).toBeNull();
    expect(lienOuvrable("accountant", "/pointeuse/borne?e=1")).toBeNull();
  });
  it("une personne de la salle n'a aucun lien vers le registre, les documents ou l'équipe (C06-323)", () => {
    for (const page of ["/administratif/securite#accidents", "/administratif/documents?e=1", "/rh/duerp", "/equipe"])
      expect(lienOuvrable("staff", page), page).toBeNull();
    expect(lienOuvrable("staff", "/administratif/pannes")).toBe("/administratif/pannes");
    expect(lienOuvrable("staff", "https://www.inrs.fr/")).toBe("https://www.inrs.fr/");
  });
  it("comptes limités à un seul module : aucun lien vers les avis, l'équipe ou le stock (C08-081)", () => {
    const seul = (code: "marketing" | "finance") => ({
      role: "module" as const,
      permissions: new Set(permissionsForModuleRoles({ [code]: "modification" })),
    });
    for (const page of ["/reputation", "/reputation/photos", "/reputation/actualites?e=1", "/facebook/avis"])
      expect(lienOuvrable(seul("marketing"), page), page).toBeNull();
    for (const page of ["/planning", "/stocks/ratio-matiere"])
      expect(lienOuvrable(seul("finance"), page), page).toBeNull();
    expect(lienOuvrable(seul("finance"), "/finance/benefice")).toBe("/finance/benefice");
  });
});
