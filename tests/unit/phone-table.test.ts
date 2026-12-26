import { globSync, readFileSync } from "node:fs";
import { Fragment, createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PhoneTable } from "@/components/ui/phone-table";
import { TreasuryChart, roundTicks } from "@/app/(app)/banque/chart";

const head = (...titles: ReactNode[]) =>
  h("thead", { key: "h" }, h("tr", null, ...titles.map((t, i) => h("th", { key: i }, t))));
const FOUR = head("Produit", "Quantité", "CA HT", "Part");
const table = (...parts: ReactNode[]) => renderToStaticMarkup(h(PhoneTable, { className: "base" }, ...parts));

describe("tableaux en cartes au téléphone (C19-008)", () => {
  it("chaque valeur porte le titre de sa colonne, y compris dans un fragment, sans toucher à la première", () => {
    const html = table(
      FOUR,
      h(
        "tbody",
        null,
        ["Café", "Thé"].map((p) =>
          h(
            "tr",
            { key: p },
            h("td", null, p),
            h(Fragment, null, h("td", null, "2"), h("td", null, "10 €")),
            h("td", { "data-label": "Part du CA" }, "5 %"),
          ),
        ),
      ),
      h("tfoot", null, h("tr", null, h("td", { colSpan: 2 }, "Total"), h("td", null, "20 €"))),
    );
    expect(html).toContain("data-phone-cards");
    expect(html).toContain('<td>Café</td><td data-label="Quantité">2</td><td data-label="CA HT">10 €</td>');
    expect(html).toContain('<td data-label="Part du CA">5 %</td>');
    // Le total saute deux colonnes : sa valeur garde le bon titre.
    expect(html).toContain('<td colSpan="2">Total</td><td data-label="CA HT">20 €</td>');
    expect(html.match(/<tr>/g)).toHaveLength(4);
  });

  it("deux groupes de lignes sans clé propre gardent des clés distinctes (C19-027)", () => {
    const group = (g: string) =>
      h(
        Fragment,
        { key: g },
        h("tr", null, h("td", null, g), h("td", null, "1"), h("td", null, "2"), h("td", null, "3")),
      );
    const el = PhoneTable({ children: [FOUR, h("tbody", { key: "b" }, group("a"), group("b"))] });
    type Node = { key: string | null; props: { children: Node[] & Node } };
    const rows = (el as unknown as Node).props.children.props.children[1]!.props.children;
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.key)).size).toBe(2);
  });

  it("titre composé lu en entier", () => {
    const html = table(
      head("Jour", ["Après impôt", h("span", { key: "s" }, "(écart)")], "A", "B"),
      h("tbody", null, h("tr", null, h("td", null, "1"), h("td", null, "2"))),
    );
    expect(html).toContain('data-label="Après impôt (écart)"');
  });

  it("le seuil suit le nombre de colonnes", () => {
    const of = (n: number) =>
      table(head(...Array.from({ length: n }, (_, i) => `C${i}`)), h("tbody", null, h("tr", null, h("td", null, "1"))));
    expect(of(3)).toContain("@max-xs:table-cartes");
    // Trois colonnes au contenu large (objectifs du budget) : en cartes aussi sur un téléphone de 390 px.
    const large = h(
      PhoneTable,
      { roomy: true },
      head("A", "B", "C"),
      h("tbody", null, h("tr", null, h("td", null, "1"))),
    );
    expect(renderToStaticMarkup(large)).toContain("@max-sm:table-cartes");
    expect(of(5)).toContain("@max-lg:table-cartes");
    expect(of(7)).toContain("@max-3xl:table-cartes");
    expect(of(11)).toContain("@max-5xl:table-cartes");
  });

  it("deux colonnes, sans en-tête ou lignes illisibles : tableau ordinaire", () => {
    const Row = () => h("tr", null, h("td", null, "1"));
    const Cell = () => h("td", null, "1");
    for (const html of [
      table(head("A", "B"), h("tbody")),
      table(h("tbody", null, h("tr", null, h("td", null, "1")))),
      table(FOUR, h("tbody", null, h(Row))),
      table(FOUR, h("tbody", null, h("tr", null, h(Cell)))),
      table(FOUR, h(Row)),
    ])
      expect(html).not.toContain("data-phone-cards");
  });
});

describe("graphique de trésorerie (C19-007)", () => {
  const chart = (balances: string[], threshold: string) =>
    renderToStaticMarkup(
      h(TreasuryChart, {
        threshold,
        series: balances.map((balance, i) => ({ date: `2026-12-0${i + 1}`, balance })),
      }),
    );

  it("graduations rondes couvrant l'étendue", () => {
    expect(roundTicks(0, 34787)).toEqual([0, 10000, 20000, 30000, 40000]);
    expect(roundTicks(-2100, 7000)).toEqual([-5000, 0, 5000, 10000]);
    expect(roundTicks(0, 0)).toHaveLength(2);
  });

  it("montants à gauche, seuil et découvert expliqués ; rien sans données ; solde nul sans erreur", () => {
    const html = chart(["8000.00", "-1500.00"], "1000");
    expect(html).toMatch(/10\s000 €/);
    expect(html).toContain("Seuil d&#x27;alerte");
    expect(html).toContain("Sous le seuil");
    expect(chart(["8000.00", "-1500.00"], "0")).toContain("Compte à découvert");
    expect(chart([], "0")).toBe("");
    expect(chart(["0"], "0")).not.toContain("NaN");
  });
});

/** Audit 360°, chantier 10, tour 46 : des lignes confiées à un autre composant perdaient leurs cartes au téléphone. */
it("PhoneTable reçoit ses lignes directement, sans StagedRows ni Ensuite autour", () => {
  const fautifs = globSync("src/**/*.tsx").filter((f) =>
    [...readFileSync(f, "utf8").matchAll(/<PhoneTable\b[\s\S]*?<\/PhoneTable>/g)].some(([t]) =>
      /<(StagedRows|Ensuite|LongList)\b/.test(t),
    ),
  );
  expect(fautifs).toEqual([]);
});
