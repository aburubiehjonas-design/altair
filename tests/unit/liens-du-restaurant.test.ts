import { lirePage } from "../lire-page";
import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Page ouverte sur un restaurant (« ?e= ») : un `Link` fixe vers une page qui dépend du restaurant le perdait et montrait
 * tous les restaurants, ou le premier (audit 360°, C11-102). Ces liens passent par `LienIci`.
 */
const PAGES = globSync("src/app/(app)/**/page.tsx");
const page = (f: string) => f.replace(/\\/g, "/").replace(/^src\/app\/\(app\)|\/page\.tsx$/g, "");
const PORTEE = new Set(
  PAGES.filter((f) => !f.includes("[") && readFileSync(f, "utf8").includes("loadScope("))
    .map(page)
    .filter(Boolean),
);
/** Menu, aide, administration ALTAIR et Mon espace ont leur propre règle. */
const AILLEURS = /\/(plateforme|aide|mon-planning|moi|shell|help|nouveautes|pwa)\//;

describe("liens fixes vers une page qui dépend du restaurant", () => {
  it("connaît les pages concernées", () => {
    expect(PORTEE.has("/haccp/registres")).toBe(true);
    expect(PORTEE.size).toBeGreaterThan(150);
  });
  it("aucun ne perd le restaurant affiché", () => {
    const perdus: string[] = [];
    for (const f of [...globSync("src/app/(app)/**/*.tsx"), ...globSync("src/components/**/*.tsx")]) {
      if (AILLEURS.test(f.replace(/\\/g, "/"))) continue;
      for (const m of readFileSync(f, "utf8").matchAll(/<Link\b[^<>]*?\shref="([^"?#]+)([^"]*)"/g))
        if (PORTEE.has(m[1]!) && !/[?&]e=/.test(m[2]!)) perdus.push(`${f} → ${m[1]}`);
    }
    expect(perdus).toEqual([]);
  });
  it("une page qui ne montre qu'un restaurant le nomme et permet d'en changer (C11-103)", () => {
    // Connexions liste les fiches de tous les restaurants ; les campagnes du groupe s'écrivent pour tous.
    const COMMUNES = new Set(["/administration/connexions", "/marketing-aujourdhui/campagnes"]);
    const muettes = PAGES.filter((f) => !f.includes("[") && !COMMUNES.has(page(f))).filter((f) => {
      const s = lirePage(f);
      return (
        s.includes("allowAll: false") && !/EstablishmentPicker|name="e"|[sS]hell|establishments=|est\.name/.test(s)
      );
    });
    expect(muettes.map(page)).toEqual([]);
  });
});
