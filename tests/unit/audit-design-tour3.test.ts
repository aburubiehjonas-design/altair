import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Audit design, tour 3 : les titres de section (h2) sont au-dessus du texte courant (17 px, text-lead).
const FILES = [
  "src/app/(app)/rh/fin-de-mois/page.tsx",
  "src/app/(app)/banque/pennylane/page.tsx",
  "src/app/(app)/packs-home.tsx",
  "src/components/shell/recent-pages-strip.tsx",
];

describe("audit design tour 3 : titres h2", () => {
  it.each(FILES)("%s : aucun h2 à la taille du texte courant", (file) => {
    const src = readFileSync(file, "utf8");
    const h2 = [...src.matchAll(/<h2\b[^>]*className=["{`]+([^"`]*)/g)].map((m) => m[1] ?? "");
    expect(h2.length).toBeGreaterThan(0);
    for (const cls of h2) expect(cls).not.toMatch(/(^|\s)text-(body|base|sm|xs|meta)(\s|$)/);
  });
});
