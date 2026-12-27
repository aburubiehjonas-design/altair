import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { doitRemonter } from "@/lib/web/ouvre-en-haut";

/** Audit 360°, chantier 11, lot 15 : du bas d'une longue page vers une courte, le titre restait caché sous le bandeau. */
describe("une nouvelle page s'ouvre en haut", () => {
  it("remonte quand on change de page", () => {
    expect(doitRemonter("/finance/benefice", "/ventes", null, "")).toBe(true);
  });
  it("garde la position sur la même page, au retour en arrière et vers une ancre", () => {
    expect(doitRemonter("/ventes", "/ventes", null, "")).toBe(false);
    expect(doitRemonter("/ventes", "/finance/benefice", "/finance/benefice", "")).toBe(false);
    expect(doitRemonter("/rh", "/rh/transports", null, "#panneau")).toBe(false);
  });
  it("oublie un retour en arrière plus ancien", () => {
    expect(doitRemonter("/ventes", "/rh", "/ventes", "")).toBe(true);
  });
  it("est branché dans le logiciel et dans Mon espace (la barre de changement de page est dans les deux)", () => {
    expect(readFileSync("src/components/shell/nav-progress.tsx", "utf8")).toContain("useOuvreEnHaut()");
    for (const f of ["src/app/(app)/layout.tsx", "src/app/mon-planning/layout.tsx"])
      expect(readFileSync(f, "utf8"), f).toContain("<NavProgress />");
  });

  it("ne plante pas quand une touche vise le document, et cache la fiche de poste d'un autre restaurant", () => {
    expect(readFileSync("src/app/(app)/altair-pdf/studio-raccourcis.ts", "utf8")).toContain(
      '?.closest?.("input, textarea, select")',
    );
    expect(readFileSync("src/app/(app)/planning/grille/historique.tsx", "utf8")).toContain(
      't?.closest?.("input, textarea, select',
    );
    for (const f of ["page.tsx", "modifier/page.tsx"])
      expect(readFileSync(`src/app/(app)/administratif/postes/[id]/${f}`, "utf8")).toContain(
        "e instanceof PermissionDeniedError) notFound()",
      );
  });

  it("redessine d'emblée toute la page du catalogue au retour en arrière, pour retrouver le même produit", () => {
    expect(readFileSync("src/app/(app)/achats/catalogue/liste-produits.ts", "utf8")).toContain("useState(estUnRetour)");
    expect(readFileSync("src/instrumentation-client.ts", "utf8")).toContain("suisLesRetours(window)");
  });
});
