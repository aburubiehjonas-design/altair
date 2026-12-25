import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { describe, expect, it } from "vitest";

/**
 * Sur iPhone, un champ de fichier avec `capture` ouvre toujours l'appareil photo : ni PDF, ni photo déjà prise. Chaque écran
 * de l'appli Commande qui propose l'appareil photo propose donc aussi un choix sans `capture` (tour 9).
 */
describe("appli Commande : appareil photo OU fichier", () => {
  const files = execSync(
    `git ls-files "src/app/(app)/achats" "src/app/(app)/stocks" "src/app/(app)/menus" "src/app/(app)/fournisseurs" src/components/purchasing`,
    { encoding: "utf8" },
  )
    .split("\n")
    .filter((f) => f.endsWith(".tsx"));

  it("aucun écran n'impose l'appareil photo", () => {
    expect(files.length).toBeGreaterThan(50);
    const seuls = files.filter((f) => {
      const src = readFileSync(f, "utf8");
      const camera = src.match(/capture="environment"/g)?.length ?? 0;
      // `{...input}` : champ partagé de PhotoButtons.
      const choix = (src.match(/type="file"/g)?.length ?? 0) + (src.match(/<input \{\.\.\.input\}/g)?.length ?? 0);
      return camera > 0 && choix <= camera;
    });
    expect(seuls).toEqual([]);
  });
});
