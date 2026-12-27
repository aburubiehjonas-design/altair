import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Pages réservées à l'administration ALTAIR (audit Achats du 21/12/2026, ACH100-01) : Next.js rend une page en même temps que
 * son layout. Une garde posée seulement dans le layout redirige le restaurant, mais la page a déjà calculé et envoyé ses
 * données dans la réponse (tableau des transferts vu dans le corps d'une redirection 307). Chaque page sous un layout gardé
 * appelle donc elle-même la garde.
 */
const APP = path.join(process.cwd(), "src/app");

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe("Pages réservées à l'administration ALTAIR", () => {
  const files = walk(APP);
  const guardedLayouts = files.filter(
    (f) => f.endsWith(`${path.sep}layout.tsx`) && readFileSync(f, "utf8").includes("requireCentralPurchasingPage("),
  );

  it("des layouts gardés existent (sinon le test ne vérifie plus rien)", () => {
    expect(guardedLayouts.length).toBeGreaterThan(0);
  });

  it("chaque page sous un layout gardé appelle la garde (ou ne fait que rediriger)", () => {
    const missing: string[] = [];
    for (const layout of guardedLayouts) {
      const dir = path.dirname(layout);
      for (const page of files.filter((f) => f.startsWith(dir + path.sep) && f.endsWith(`${path.sep}page.tsx`))) {
        const src = readFileSync(page, "utf8");
        const redirectOnly =
          /export default async function \w+\(\) \{\s*const s = await requirePage\(\);\s*redirect\(/.test(src);
        if (!src.includes("requireCentralPurchasingPage(") && !redirectOnly) missing.push(path.relative(APP, page));
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("Brouillon préparé par ALTAIR sans prix connu (ACH100-03)", () => {
  it("le commentaire nomme les produits sans prix, en restant court", async () => {
    const { unpricedNote } = await import("@/lib/purchasing/unpriced-note");
    expect(unpricedNote([])).toBe("");
    expect(unpricedNote(["Beurre"])).toBe(
      " Prix inconnu, à saisir avant l'envoi (« à confirmer » sur le bon sinon) : Beurre.",
    );
    const long = unpricedNote(Array.from({ length: 9 }, () => "x".repeat(300)));
    expect(long).toContain("et 4 autres");
    expect(long.length).toBeLessThan(500);
  });
});
