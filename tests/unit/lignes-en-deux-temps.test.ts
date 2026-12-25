import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LongList } from "@/app/(app)/administratif/long-list";
import { PhoneTable } from "@/components/ui/phone-table";
import { StagedRows } from "@/components/ui/staged-rows";

/** Audit 360°, chantier 10, tour 24 : une longue liste écrite par le serveur n'envoie que son début dans la page. */
const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => createElement("li", { key: i, id: `l${i}` }, `Ligne ${i}`));
const html = (n: number, first?: number) => renderToStaticMarkup(createElement(StagedRows, { rows: rows(n), first }));

describe("StagedRows", () => {
  it("les premières lignes, dans l'ordre, sans rien autour", () => {
    const s = html(400);
    expect(s.match(/<li/g)).toHaveLength(30);
    expect(s.startsWith('<li id="l0">Ligne 0</li><li id="l1">')).toBe(true);
    expect(html(400, 10).match(/<li/g)).toHaveLength(10);
  });
  it("liste courte ou vide : tout de suite entière", () => {
    expect(html(12).match(/<li/g)).toHaveLength(12);
    expect(html(0)).toBe("");
  });
});

describe("composants communs (tour 25)", () => {
  it("« Voir la suite » : le nombre est annoncé, les lignes repliées ne sont pas dans le HTML", () => {
    const s = renderToStaticMarkup(createElement(LongList, { rows: rows(60) }));
    expect(s.match(/<li/g)).toHaveLength(10);
    expect(s).toContain("Voir la suite (50)");
  });
  it("tableau en cartes : entier jusqu'à 40 lignes, son début au-delà, avec le titre de chaque colonne", () => {
    const table = (n: number) => {
      const tr = (tag: string, key: number, cells: string[]) =>
        createElement(
          "tr",
          { key },
          cells.map((c) => createElement(tag, { key: c }, c)),
        );
      const lines = Array.from({ length: n }, (_, i) => tr("td", i, ["a", "b", "c"]));
      return renderToStaticMarkup(
        createElement(
          PhoneTable,
          null,
          createElement("thead", null, tr("th", 0, ["Nom", "Quantité", "Prix"])),
          createElement("tbody", null, lines),
        ),
      );
    };
    expect(table(40).match(/<tr/g)).toHaveLength(41);
    expect(table(41).match(/<tr/g)).toHaveLength(31);
    expect(table(41).match(/data-label="Prix"/g)).toHaveLength(30);
  });
});
