import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { PACK_CODES, SIDES, pathHidden, viewFor } from "@/lib/modules/packs";
import { auditChecks } from "@/lib/seo/rules";

/**
 * Relevé du 22/12/2026 : des boutons menaient encore à des pages retirées ou masquées (l'accueil s'ouvrait à la place).
 * Aucun lien écrit en dur dans un écran ne vise une page masquée quand tous les packs sont ouverts.
 */
const view = viewFor(PACK_CODES, SIDES);

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? files(p) : p.endsWith(".tsx") ? [p] : [];
  });
}

/**
 * Exceptions : écrans masqués eux-mêmes (sauf « /connect/google_account », ouvert depuis Marketing › Google) ; liens rendus seulement si leur module est ouvert (`reservationsOpen`, `canTasks`,
 * `canReport`) ; adresse technique qui renvoie chez Meta (aucune page).
 */
const HIDDEN_SCREENS = [
  join("(app)", "connect", "page.tsx"),
  join("(app)", "connect", "comptes") + sep,
  join("(app)", "maintenance") + sep,
];
const GUARDED = new Set([
  "/reservations/nouvelle",
  "/reservations/",
  "/taches",
  "/maintenance/panne",
  "/connect/oauth/meta",
]);

describe("liens vers des pages masquées", () => {
  it("aucun écran ne propose une page retirée ou masquée", () => {
    const bad: string[] = [];
    for (const f of [...files("src/app"), ...files("src/components")]) {
      if (HIDDEN_SCREENS.some((h) => f.includes(h))) continue;
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/\bhref(?:=\{?|:\s*)["'`](\/[^"'`?#$]*)/g)) {
        const path = m[1]!;
        if (GUARDED.has(path)) continue;
        if (pathHidden(path.replace(/(.)\/$/, "$1"), view)) bad.push(`${f} → ${path}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("les alertes du compte ouvrent une page visible (C07-098)", () => {
    // Guides de mise en route retirés de l'écran : gardés pour leurs calculs, leurs liens ne s'affichent plus.
    const SANS_ECRAN = ["accounts-setup.ts", "getting-started.ts", "setup-guide.ts"];
    const dir = "src/lib/services/account";
    const bad: string[] = [];
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".ts") && !SANS_ECRAN.includes(x)))
      for (const m of readFileSync(join(dir, f), "utf8").matchAll(/\bhref:\s*["'`](\/[^"'`?#$]*)/g))
        if (pathHidden(m[1]!.replace(/(.)\/$/, "$1"), view)) bad.push(`${f} → ${m[1]}`);
    expect(bad).toEqual([]);
  });

  it("les conseils de Référencement ouvrent des pages visibles", () => {
    const checks = auditChecks({
      input: {
        name: "",
        addressLine: null,
        postalCode: null,
        city: null,
        phone: null,
        website: null,
        email: null,
        description: null,
        cuisines: [],
        priceRange: null,
        menuUrl: null,
        links: {},
        keywords: [],
        hours: [],
        bookingUrl: null,
      },
      listings: [],
      reviewUrl: null,
      recentReviews: 0,
      repliedRecentReviews: 0,
    });
    const hrefs = checks.flatMap((c) => (c.href ? [c.href] : []));
    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs.filter((h) => pathHidden(h.split(/[?#]/)[0]!, view))).toEqual([]);
  });
});
