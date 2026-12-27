import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** C10-085 : la barre des applications (une quarantaine d'icônes) pesait sur chaque écran du site, qui ne l'affiche pas. */
describe("barre du bas : le site ne porte pas celle des applications", () => {
  it.each(["src/app/(app)/layout.tsx", "src/app/(app)/cadre-tablette.tsx", "src/components/shell/unified-tab-bar.tsx"])(
    "%s ne la charge pas d'office",
    (file) => {
      expect(readFileSync(file, "utf8")).not.toMatch(/from "(@\/components\/shell|\.)\/tab-bar"/);
    },
  );

  it("elle est chargée à part, et toujours dessinée par le serveur (pas de barre qui apparaît après coup)", () => {
    const lazy = readFileSync("src/components/shell/store-app-only.tsx", "utf8");
    const line = /export const TabBar = dynamic\([\s\S]*?\);\n/.exec(lazy)?.[0];
    expect(line).toContain('import("./tab-bar")');
    expect(line).not.toContain("ssr: false");
  });
});
