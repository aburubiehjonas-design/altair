import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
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
