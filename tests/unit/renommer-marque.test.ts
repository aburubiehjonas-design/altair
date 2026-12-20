// Lot C « rachat » (v0.672) : nom de marque en un seul endroit et renommage outillé.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error script Node en JavaScript, sans types
import { concerne, renommer } from "../../scripts/renommer-marque.mjs";
import { BRAND, BRAND_FILES, BRAND_URL } from "@/lib/brand";
import { OFFICIAL_URL } from "@/lib/site/url";
import { ALTAIR_COPYRIGHT } from "@/components/brand/origin";
import { existsSync } from "node:fs";

describe("marque en un seul endroit", () => {
  it("le site, le copyright et l'adresse lisent src/lib/brand.ts", () => {
    expect(OFFICIAL_URL).toBe(BRAND_URL);
    expect(BRAND_URL).toBe(`https://${BRAND.domain}`);
    expect(ALTAIR_COPYRIGHT).toBe(`© 2021 ${BRAND.name}`);
    const layout = readFileSync("src/app/layout.tsx", "utf8");
    expect(layout).toContain("BRAND.name");
    expect(layout).not.toMatch(new RegExp(`"${BRAND.name}`));
  });

  it("chaque fichier de logo listé existe", () => {
    for (const f of BRAND_FILES) expect(existsSync(f), f).toBe(true);
  });
});

describe("pnpm marque:renommer", () => {
  it("remplace le mot de marque et laisse les identifiants techniques", () => {
    const src = [
      "Bienvenue dans ALTAIR.",
      "« ALTAÏR PDF »",
      "© 2021 ALTAIR",
      "process.env.ALTAIR_ENV",
      'Buffer.from("ALTAIR-CHIFFRE-1:")',
      's.indexOf("ALTAIR-OCR:")',
      "AltairApp/1.0 altair_session data-altair",
      "ALTAIRS ALTAIRPARIS",
      "le compte ALTAIR-ci", // tiret suivi d'une minuscule : texte ordinaire
      "ALTAIR.klencio.fr:443", // adresse écrite en capitales
    ].join("\n");
    const { texte, n } = renommer(src, "NOUVEAU");
    expect(n).toBe(4);
    expect(texte).toContain("Bienvenue dans NOUVEAU.");
    expect(texte).toContain("« NOUVEAU PDF »");
    expect(texte).toContain("process.env.ALTAIR_ENV");
    expect(texte).toContain('"ALTAIR-CHIFFRE-1:"');
    expect(texte).toContain('"ALTAIR-OCR:"');
    expect(texte).toContain("AltairApp/1.0 altair_session data-altair");
    expect(texte).toContain("ALTAIRS ALTAIRPARIS");
    expect(texte).toContain("le compte NOUVEAU-ci");
    expect(texte).toContain("ALTAIR.klencio.fr:443");
  });

  it("ne touche ni à l'historique ni aux migrations", () => {
    expect(concerne("src/app/layout.tsx")).toBe(true);
    expect(concerne("public/manifest.webmanifest")).toBe(true);
    expect(concerne("src/lib/releases/archive.ts")).toBe(false);
    expect(concerne("versions/0.661.0.md")).toBe(false);
    expect(concerne("drizzle/0001_init.sql")).toBe(false);
    expect(concerne("CHANGELOG.md")).toBe(false);
    expect(concerne("public/brand/icon-192.png")).toBe(false);
  });
});
