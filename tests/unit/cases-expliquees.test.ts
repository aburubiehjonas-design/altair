import { globSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Label } from "@/components/ui/primitives";

const sources = globSync("src/**/*.tsx").map((f) => [f, readFileSync(f, "utf8")] as const);

describe("Cases à remplir : les plus difficiles disent quoi mettre (tour 18)", () => {
  it("le « ? » est à côté du nom de la case, jamais dedans : le toucher n'ouvre pas le clavier", () => {
    const html = renderToStaticMarkup(createElement(Label, { htmlFor: "x", aide: "Sur le Kbis.", children: "RCS" }));
    expect(html).toMatch(/<\/label>.*<button/);
    expect(html).toContain("Que mettre dans cette case ?");
    expect(renderToStaticMarkup(createElement(Label, { htmlFor: "x", children: "Nom" }))).not.toContain("<button");
  });

  it("une explication est une phrase courte et complète", () => {
    const aides = sources.flatMap(([f, s]) => [...s.matchAll(/\baide="([^"]+)"/g)].map((m) => [f, m[1]!] as const));
    expect(aides.length).toBeGreaterThanOrEqual(20);
    expect(aides.filter(([, t]) => t.length > 200 || !/^[A-ZÀÉÊ].*[.…]$/.test(t))).toEqual([]);
  });

  it("aucune case ne s'appelle « jeton », « fenêtre » ou « nature de la donnée »", () => {
    const seen = sources
      .filter(([f]) => !f.includes("/plateforme/"))
      .flatMap(([f, s]) =>
        [...s.matchAll(/<Label[^>]*>\s*([^<{]+)/g)]
          .filter((m) => /\bjeton\b|fenêtre|nature de la donnée|\btoken\b/i.test(m[1]!.replace(/« token »/, "")))
          .map((m) => `${f} : ${m[1]!.trim()}`),
      );
    expect(seen).toEqual([]);
  });
});
