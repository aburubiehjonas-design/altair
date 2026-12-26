import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("applis des stores, tour 89 : l'alerte d'un autre module garde son texte dans la liste", () => {
  // Le garde des liens retirait le lien, donc tout le texte : il restait une icône et une croix, et la cloche comptait l'alerte.
  expect(readFileSync("src/components/notifications/list.tsx", "utf8")).toMatch(
    /<Link\s+href=\{href\}\s+prefetch=\{false\}\s+data-par-le-site/,
  );
});
