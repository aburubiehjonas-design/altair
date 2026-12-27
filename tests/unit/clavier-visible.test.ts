import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

/** Au clavier seul, on voit toujours où l'on est (C14-213). */
it("un champ de fichier invisible montre le contour sur son bouton", () => {
  expect(readFileSync("src/app/globals.css", "utf8")).toMatch(
    /label:has\(input\.sr-only:focus-visible\) \{ outline: 2px solid/,
  );
});
