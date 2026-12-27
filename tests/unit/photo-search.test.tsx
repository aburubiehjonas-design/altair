import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PhotoSearch, photoQuery } from "@/components/social/photo-search";

const html = (q: string, total: number, found: number) =>
  renderToStaticMarkup(<PhotoSearch page="/instagram/photos" establishmentId="e1" q={q} total={total} found={found} />);

describe("recherche dans Mes photos", () => {
  it("proposée au-delà d'une page, gardée tant qu'une recherche est en cours", () => {
    expect(html("", 24, 24)).toBe("");
    expect(html("", 25, 25)).toContain('type="search"');
    expect(html("tarte", 3, 1)).toContain('value="tarte"');
    expect(html("tarte", 3, 1)).not.toContain("Aucune photo ne correspond");
  });
  it("sans résultat : un retour à toutes les photos du même restaurant", () => {
    expect(html("zz", 30, 0)).toContain('href="/instagram/photos?e=e1"');
    expect(photoQuery(["a", "b"])).toBe("");
    expect(photoQuery(`  ${"x".repeat(200)}`)).toHaveLength(80);
  });
});
