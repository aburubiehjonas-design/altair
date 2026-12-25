import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Audit 360° Achats, tour 19 : pages longues au téléphone. Rien n'est retiré, les répétitions sont regroupées.
const read = (p: string) => readFileSync(p, "utf8");

describe("Achats au téléphone : pages plus courtes", () => {
  it("contrôle des commandes : deux documents absents dans un seul cadre, et toujours séparés sur grand écran (C03-174)", () => {
    const s = read("src/app/(app)/achats/controle/order-cards.tsx");
    expect(s).toContain("data-both-missing");
    expect(s).toContain("`${DOC} max-md:hidden`");
    // Un seul cadre pour la commande et ses deux documents absents (C03-202), qui dit toujours ce qui manque.
    expect(s).toContain('md:hidden" data-both-missing');
    expect(s.match(/<div className=\{doc\}>/g)).toHaveLength(3);
    expect(s).toMatch(/Donnée manquante :/);
  });
  it("seuils : unité dite une fois à côté du nom, et dans chaque case sur grand écran (C03-175)", () => {
    const s = read("src/app/(app)/stocks/product-forms.tsx");
    expect(s).toContain('<span className="ml-2 text-xs text-muted md:hidden">en {r.unit}</span>');
    expect(s.match(/compact \? "" : "max-md:hidden"/g)).toHaveLength(2);
  });
});
