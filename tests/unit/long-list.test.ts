import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { searchKey } from "@/lib/search/pages";
import { LONG_LIST_STEP, LongList, longListFound } from "@/components/ui/long-list";

describe("Longue liste de réglages (audit 360° C07-015)", () => {
  const noms = Array.from({ length: 60 }, (_, i) => searchKey(`Restaurant ${i + 1} Évry`));

  it("montre les vingt premières lignes et propose les autres", () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({ id: String(i), search: `Restaurant ${i}`, node: `n${i}` }));
    const html = renderToStaticMarkup(createElement(LongList, { rows, placeholder: "Chercher", empty: "Rien" }));
    expect(html.match(/<li hidden/g)).toHaveLength(60 - LONG_LIST_STEP);
    expect(html).toContain("Tout afficher (60)");
  });

  it("cherche dans toutes les lignes, même celles qui ne sont pas encore affichées, sans accent ni majuscule", () => {
    expect(longListFound(noms, "restaurant 57")).toEqual([56]);
    expect(longListFound(noms, "EVRY")).toHaveLength(60);
    expect(longListFound(noms, "")).toHaveLength(60);
    expect(longListFound(noms, "Lyon")).toHaveLength(0);
  });

  it("ne laisse pas de ligne blanche quand il n'y a encore rien (C07-164)", () => {
    const html = renderToStaticMarkup(createElement(LongList, { rows: [], placeholder: "Chercher", empty: "Rien" }));
    expect(html).not.toContain("py-3");
  });
});
