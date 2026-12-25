import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lire = (p: string) => readFileSync(p, "utf8");

/** Audit HACCP, tour 36. */
describe("HACCP, tour 36", () => {
  it("C01-261 : au téléphone, « Annuler » est à côté du détail du nettoyage, sans ligne à lui seul", () => {
    const src = lire("src/app/(app)/haccp/nettoyage/page.tsx");
    expect(src).not.toContain("<span />");
    expect(src.match(/par \{by\}/g)).toHaveLength(1);
  });
  it("C01-262 : sur tablette, la marge des registres n'efface plus la place des libellés", () => {
    const css = lire("src/app/(app)/haccp/haccp.css");
    const tablette = css.slice(css.indexOf("@media (max-width: 1119.98px)"));
    expect(tablette).toMatch(/td\[data-label\] \{[^}]*padding-left: 8\.25rem !important;/);
  });
  it("C01-263 : le titre du filtre public des allergènes est dans son cadre", () => {
    expect(lire("src/app/allergenes/[jeton]/filter.tsx")).toMatch(/<legend className="float-left /);
  });
});
