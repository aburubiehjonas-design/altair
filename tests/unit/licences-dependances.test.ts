// Lot B « rachat » (v0.662) : licence propriétaire et contrôle des licences des dépendances.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error script Node en JavaScript, sans types
import { licenceAcceptee } from "../../scripts/licences.mjs";

describe("licences des dépendances", () => {
  it("accepte les licences permissives et le copyleft faible listé", () => {
    for (const l of ["MIT", "ISC", "Apache-2.0", "BSD-3-Clause", "0BSD", "LGPL-3.0-or-later", "MPL-2.0"]) {
      expect(licenceAcceptee(l)).toBe(true);
    }
  });

  it("refuse GPL, AGPL, SSPL et les licences inconnues ou absentes", () => {
    for (const l of ["GPL-3.0", "GPL-2.0-only", "AGPL-3.0-or-later", "SSPL-1.0", "UNKNOWN", "", undefined]) {
      expect(licenceAcceptee(l)).toBe(false);
    }
  });

  it("lit les expressions SPDX OR / AND", () => {
    expect(licenceAcceptee("(BSD-3-Clause OR GPL-2.0)")).toBe(true);
    expect(licenceAcceptee("(MIT AND Zlib)")).toBe(true);
    expect(licenceAcceptee("(MIT AND GPL-3.0)")).toBe(false);
    expect(licenceAcceptee("GPL-3.0 OR AGPL-3.0")).toBe(false);
  });

  it("le dépôt porte une licence propriétaire AJM et la notice des tiers", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.license).toBe("UNLICENSED");
    expect(pkg.scripts.licences).toBe("node scripts/licences.mjs");
    const licence = readFileSync("LICENSE", "utf8");
    expect(licence).toContain("AJM SAS");
    expect(licence).toContain("Tous droits réservés");
    expect(readFileSync("THIRD_PARTY_LICENSES.md", "utf8")).toContain("Licences des composants tiers");
    expect(readFileSync(".github/workflows/ci.yml", "utf8")).toContain("pnpm licences --sbom");
  });
});
