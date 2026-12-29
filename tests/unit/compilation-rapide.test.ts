import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { SourceMap } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

const racine = process.cwd();
const script = (nom: string, args: string[], cwd: string) =>
  execFileSync("node", [path.join(racine, "scripts", nom), ...args], { cwd, encoding: "utf8" });

describe("code préparé en arrière-plan par Chrome (C10-102)", () => {
  it("la construction marque les fichiers servis, après next build", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: { build: string } };
    expect(scripts.build).toMatch(/next build && node scripts\/compilation-rapide\.mjs && /);
  });

  it("consigne en toute première ligne, code intact, une seule fois ; les autres fichiers ne changent pas", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "compilation-"));
    mkdirSync(path.join(dir, "chunks"));
    writeFileSync(path.join(dir, "chunks/a.js"), "(()=>{let é=1})();");
    writeFileSync(path.join(dir, "chunks/a.css"), "a{color:red}");
    expect(script("compilation-rapide.mjs", [dir], racine)).toContain("1 fichiers");
    expect(script("compilation-rapide.mjs", [dir], racine)).toContain("0 fichiers");
    expect(readFileSync(path.join(dir, "chunks/a.js"), "utf8")).toBe(
      "//# allFunctionsCalledOnLoad\n(()=>{let é=1})();",
    );
    expect(readFileSync(path.join(dir, "chunks/a.css"), "utf8")).toBe("a{color:red}");
  });

  it("une erreur dans un fichier marqué garde sa vraie ligne du dépôt (carte simple et carte par sections)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "compilation-"));
    const chunks = path.join(dir, ".next/static/chunks");
    mkdirSync(chunks, { recursive: true });
    mkdirSync(path.join(dir, ".next/server"), { recursive: true });
    const simple = { version: 3, sources: ["src/lib/x.ts"], names: [], mappings: "AAEE" };
    const cartes = { a: simple, b: { version: 3, sections: [{ offset: { line: 0, column: 0 }, map: simple }] } };
    for (const [nom, carte] of Object.entries(cartes)) {
      writeFileSync(path.join(chunks, `${nom}.js`), `f();\n//# sourceMappingURL=${nom}.js.map`);
      writeFileSync(path.join(chunks, `${nom}.js.map`), JSON.stringify(carte));
    }
    script("compilation-rapide.mjs", [], dir);
    script("cartes-erreurs.mjs", [path.join(dir, "sortie")], dir);
    for (const nom of Object.keys(cartes)) {
      const carte = JSON.parse(
        gunzipSync(readFileSync(path.join(dir, `sortie/static/chunks/${nom}.js.map.gz`))).toString("utf8"),
      );
      // Ligne 2 du fichier servi (index 1) = ligne 3 du fichier d'origine (index 2).
      expect(new SourceMap(carte).findEntry(1, 0), nom).toMatchObject({
        originalSource: "src/lib/x.ts",
        originalLine: 2,
      });
    }
  });
});
