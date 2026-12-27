import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// C08-017 et C21-017 : hors d'une zone de page, la case qui ouvre le menu échappait aux lecteurs d'écran (règle axe « region »).
it("la case du menu est dans la zone « Menu », avec le menu et son voile", () => {
  const source = readFileSync("src/app/(app)/layout.tsx", "utf8");
  const zone = /<aside className="contents" aria-label="Menu" data-tiroir>([\s\S]*?)<\/aside>/.exec(source)?.[1] ?? "";
  expect(zone).toContain('id="nav-toggle"');
  expect(zone).toContain("<ActiveSidebar");
  expect(zone).toContain('htmlFor="nav-toggle"');
  // Fermé, il ne doit pas recevoir le clavier ni être lu : hors de l'écran ne suffit pas.
  expect(zone).toContain("max-lg:invisible max-lg:peer-checked:visible");
});
