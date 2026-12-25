import { renderToStaticMarkup } from "react-dom/server";
import { createElement as h } from "react";
import { describe, expect, it } from "vitest";
import { PhoneTable, hideIfEmpty } from "@/components/ui/phone-table";

/** Tour 67 (C19-230) : au téléphone, une carte ne montre que ce que la source donne. */
describe("cartes au téléphone", () => {
  it("cache une case vide, jamais un zéro connu", () => {
    for (const v of [null, undefined, "", false]) expect(hideIfEmpty(v)).toContain("hidden!");
    for (const v of [0, "0", "Midi", true]) expect(hideIfEmpty(v)).toBe("");
  });
  it("un titre de colonne réservé aux lecteurs d'écran n'est pas répété dans chaque carte", () => {
    const row = (type: string, cells: unknown[]) =>
      h("tr", null, ...cells.map((c, i) => h(type, { key: i }, c as string)));
    const html = renderToStaticMarkup(
      h(
        PhoneTable,
        null,
        h("thead", null, row("th", ["Libellé", "HT", h("span", { className: "sr-only" }, "Actions")])),
        h("tbody", null, row("td", ["Loyer", "1 000,00 €", "Supprimer"])),
      ),
    );
    expect(html).toContain('data-label="HT"');
    expect(html).not.toContain('data-label="Actions"');
    expect(html).toContain('<span class="sr-only">Actions</span>');
  });
});
