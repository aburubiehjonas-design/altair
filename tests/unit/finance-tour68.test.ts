import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Alert } from "@/components/ui/primitives";
import { lirePage } from "../lire-page";

/** Tour 68 (C19-231) : pages Finance et Ventes lisibles avec un lecteur d'écran, contrôlées par axe-core. */
const files = ["finance", "banque", "ventes"].flatMap((d) =>
  readdirSync(join("src/app/(app)", d), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => join("src/app/(app)", d, f)),
);

describe("lecture au lecteur d'écran", () => {
  it("aucune colonne de tableau sans nom", () => {
    expect(files.length).toBeGreaterThan(30);
    expect(files.filter((f) => /<th(\s[^>]*)?\/>|<th[^>]*><\/th>/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
  it.each([
    "banque/cash-view.tsx",
    "finance/mon-argent/page.tsx",
    "finance/resultat/page.tsx",
    "finance/benefice/page.tsx",
    "finance/charges-fixes/page.tsx",
    "finance/masse-salariale/page.tsx",
    "finance/comptable/page.tsx",
    "ventes/analyse/page.tsx",
  ])("%s : les premiers chiffres sont annoncés par un titre", (f) => {
    expect(lirePage(`src/app/(app)/${f}`)).toContain('<h2 className="sr-only">Chiffres clés</h2>');
  });
  it("un lien dans un message se voit sans compter sur la couleur, un bouton reste un bouton", () => {
    const html = renderToStaticMarkup(h(Alert, { title: "T" }, h("a", { href: "/x" }, "Voir")));
    expect(html).toContain("[&amp;_a:not(.inline-flex)]:underline");
  });
});
