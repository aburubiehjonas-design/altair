import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DeletionGroups, totalEfface } from "@/components/admin/deletion-groups";

/** Audit 360° chantier 07, C07-120 : la liste de ce qui sera effacé se lit en un écran, sans rien perdre. */
describe("ce qui sera effacé avec un établissement ou une société", () => {
  const html = renderToStaticMarkup(
    createElement(DeletionGroups, {
      groups: [
        {
          key: "ventes",
          label: "Ventes",
          total: 3306,
          items: [
            { table: "budgets", label: "budgets mensuels", count: 36 },
            { table: "sales", label: "lignes de ventes", count: 3270 },
          ],
        },
        { key: "stock", label: "Stock", total: 4, items: [{ table: "inv", label: "inventaires", count: 4 }] },
      ],
    }),
  );

  it("montre une ligne par famille, repliée, avec son total", () => {
    expect(html.match(/<details/g)).toHaveLength(2);
    expect(html).not.toMatch(/<details[^>]* open/);
    const lignes = [...html.matchAll(/<summary[^>]*>(.*?)<\/summary>/g)].map((m) =>
      m[1]!
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );
    expect(lignes).toEqual(["Ventes 3 306", "Stock 4"]);
  });

  it("garde le détail complet dans chaque famille", () => {
    for (const mot of ["budgets mensuels", "lignes de ventes", "inventaires"]) expect(html).toContain(mot);
    expect(totalEfface(3310).replace(/\s/g, " ")).toBe("3 310 éléments au total");
  });
});
