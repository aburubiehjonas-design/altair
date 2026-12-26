import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LotPlace } from "@/components/haccp/lot-place";

describe("lot cherché dans un seul restaurant (C08-192)", () => {
  it("nomme le restaurant et propose de chercher le même lot dans tous", () => {
    const html = renderToStaticMarkup(<LotPlace name="Café Démo" query="L23 & 4" />);
    expect(html).toContain("Recherche faite seulement dans Café Démo");
    expect(html).toContain('href="/haccp/tracabilite/lot?e=all&amp;q=L23+%26+4"');
    expect(html).toContain("Chercher dans tous");
  });

  it("la page le dit avant les résultats, que le lot soit trouvé ou non", () => {
    const page = readFileSync("src/app/(app)/haccp/tracabilite/lot/page.tsx", "utf8");
    expect(page).toContain('scope.establishments.length > 1 && scope.selection !== "all"');
    expect(page.indexOf("<LotPlace")).toBeGreaterThan(0);
    expect(page.indexOf("<LotPlace")).toBeLessThan(page.indexOf("Rien trouvé pour"));
  });
});
