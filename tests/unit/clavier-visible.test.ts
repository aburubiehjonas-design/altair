import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

/** Au clavier seul, on voit toujours où l'on est (C14-209, C14-213). */
it("ordinateur : la case du menu, inutile et invisible, n'est plus un arrêt du clavier", () => {
  const source = readFileSync("src/app/(app)/layout.tsx", "utf8");
  expect(source).toMatch(/id="nav-toggle"\s+className="peer sr-only lg:hidden"/);
});
it("un champ de fichier invisible montre le contour sur son bouton", () => {
  expect(readFileSync("src/app/globals.css", "utf8")).toMatch(
    /label:has\(input\.sr-only:focus-visible\) \{ outline: 2px solid/,
  );
});
