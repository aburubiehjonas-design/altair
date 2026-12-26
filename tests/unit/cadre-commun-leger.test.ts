import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Audit vitesse du 23/12/2026 (chantier 10, C10-008) : le code commun à toutes les pages était à 300 octets de sa limite.
 * Ce qui ne sert qu'à certains (recherche ouverte, tablette, applis des stores) ou après l'affichage (mesures) se charge à part.
 */
const read = (f: string) => readFileSync(f, "utf8");
const staticImports = (f: string) =>
  [...read(f).matchAll(/^import\s+(?!type\b)[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[1]!);

describe("cadre commun : pas de code inutile dans chaque page", () => {
  it("la mise en page ne charge pas d'office les écrans de tablette ni des applis", () => {
    const files = [
      "layout.tsx",
      "cadre-tablette.tsx",
      "cadre-compte.tsx",
      "cadre-bandeaux.tsx",
      "cadre-en-tete.tsx",
    ].flatMap((f) => staticImports(`src/app/(app)/${f}`));
    for (const f of [
      "device-logout",
      "store-app-link-guard",
      "store-app-files",
      "pull-to-refresh",
      "app-push",
      "day-watch",
      "back-closes",
    ])
      expect(files.filter((x) => x.endsWith(`/${f}`))).toEqual([]);
  });
  it("les fenêtres de recherche et la mesure web-vitals sont importées à la demande", () => {
    expect(staticImports("src/components/shell/quick-search.tsx")).not.toContain("./quick-search-dialogs");
    expect(read("src/components/shell/quick-search.tsx")).toContain('import("./quick-search-dialogs")');
    expect(staticImports("src/components/pwa/vitals-reporter.tsx")).not.toContain("next/web-vitals");
    expect(read("src/components/pwa/vitals-reporter.tsx")).toContain('import("./vitals-measure")');
  });
  it("le menu du navigateur n'amène ni les packs ni les tableaux de bord", () => {
    const files = staticImports("src/lib/shell/categories.ts");
    expect(files).not.toContain("@/lib/shell/navigation");
    expect(files).not.toContain("@/lib/modules/packs");
  });
});
