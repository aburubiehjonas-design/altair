import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

/** C10-089 : au clavier d'une tablette, la liste « Page ▾ » et le menu « Plus » restaient ouverts et couvraient la page. */
it.each([
  ["src/components/shell/sub-nav.tsx", "setOpenAt(null);\n      bouton.current?.focus("],
  ["src/components/shell/back-closes.tsx", "menu?.click();\n      menu?.focus("],
])("%s : Échap ferme et rend le curseur au bouton", (fichier, geste) => {
  const code = readFileSync(fichier, "utf8");
  expect(code).toContain('e.key !== "Escape" || e.defaultPrevented');
  expect(code).toContain(geste);
});
