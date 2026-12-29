import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import config from "../../next.config";

const DIR = "public/produits";
const drawings = readdirSync(DIR).filter((f) => f.endsWith(".svg"));

describe("illustrations des plats et des produits (audit vitesse, tour 144)", () => {
  it("chaque dessin a son image toute faite (sinon : node scripts/icones-webp.mjs)", () => {
    expect(drawings.length).toBeGreaterThan(100);
    for (const f of drawings) {
      const image = `${DIR}/${f.replace(/\.svg$/, ".webp")}`;
      expect(existsSync(image), image).toBe(true);
      expect(readFileSync(image).subarray(8, 12).toString("latin1"), image).toBe("WEBP");
    }
  });
  it("aucune page ne montre le dessin SVG, long à construire pour un téléphone", () => {
    for (const f of [
      "src/components/purchasing/product-thumb.tsx",
      "src/lib/purchasing/product-images.ts",
      "src/lib/recipes/categories.ts",
      "src/lib/recipes/dish-image.ts",
    ])
      expect(readFileSync(f, "utf8"), f).not.toMatch(/\/produits\/[^`"*]*\.svg/);
  });
  it("les fichiers livrés sont gardés par le navigateur, pas les photos qui ont leur propre règle", async () => {
    const rules = (await config.headers!()).filter((r) => r.source.startsWith("/produits/"));
    expect(rules.map((r) => r.source)).toEqual([
      "/produits/:file([\\w-]+\\.(?:svg|webp))",
      "/produits/categories/:path*",
    ]);
    for (const r of rules) expect(r.headers[0]?.value).toMatch(/^public, max-age=86400/);
  });
});
