import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** « L'essentiel » en tête des textes juridiques : aucun délai qui ne soit pas écrit dans le texte complet. */
describe("L'essentiel des textes juridiques", () => {
  it.each(["cgu", "sous-traitance", "confidentialite"])("%s : chaque délai cité est dans le texte", (page) => {
    const source = readFileSync(`src/app/${page}/page.tsx`, "utf8");
    const [, essentials, body] = /essentials=\{\[([\s\S]*?)\]\}([\s\S]*)/.exec(source) ?? [];
    expect(essentials?.trim()).toBeTruthy();
    const plain = body!.replace(/\s+/g, " ");
    for (const [delay] of essentials!.matchAll(/\d+ (?:jours|heures)|un mois/g)) expect(plain).toContain(delay);
    for (const [, n] of essentials!.matchAll(/article (\d+)/g)) expect(plain).toContain(`<h2>${n}. `);
  });
});
