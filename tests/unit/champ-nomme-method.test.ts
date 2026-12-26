import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Appli Commande, tour 125 : dans un formulaire qui a un champ nommé « method » (valorisation du stock, plan de
// nettoyage), `form.method` rend le champ, pas « get » ou « post » : appeler `.toLowerCase()` dessus plantait.
describe("fichiers dans les applis", () => {
  it("lit la méthode d'un formulaire avec getAttribute", () => {
    const src = readFileSync("src/components/shell/store-app-files.tsx", "utf8");
    expect(src).toContain('f.getAttribute("method")');
    expect(src).not.toMatch(/\bf\.method\b/);
  });
});
