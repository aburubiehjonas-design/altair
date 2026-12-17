import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildCodeMap, codeSignals, countTestCases, markdownTitle } from "@/lib/platform/code-map-build";
import { loadCodeMap } from "@/lib/platform/code-map";
import { QUALITY_AXES, QUALITY_EVALUATIONS, qualityScore } from "@/lib/platform/quality";

/** Accueil développeur (lot 5 de l'audit du code, v0.485) : documentation rangée, liens valides, carte du code. */
describe("documentation du dépôt", () => {
  const mdFiles = execSync("git ls-files '*.md'", { encoding: "utf8" })
    .trim()
    .split("\n")
    .filter((f) => !f.startsWith("node_modules/"));

  it("la racine garde au plus 16 documents (le reste est rangé dans docs/)", () => {
    const root = readdirSync(".").filter((f) => f.endsWith(".md"));
    expect(root.length).toBeLessThanOrEqual(16);
    for (const f of ["README.md", "ARCHITECTURE.md", "CONTRIBUTING.md", "CLAUDE.md", "CHANGELOG.md"])
      expect(root).toContain(f);
  });

  it("chaque lien relatif vers un document Markdown mène à un fichier existant", () => {
    const broken: string[] = [];
    for (const f of mdFiles) {
      for (const m of readFileSync(f, "utf8").matchAll(/\]\(([^)#\s]+\.md)(#[^)]*)?\)/g)) {
        if (/^[a-z]+:/i.test(m[1]!)) continue;
        if (!existsSync(join(dirname(f), m[1]!))) broken.push(`${f} → ${m[1]}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it("AGENTS.md ne donne d'accord permanent de mise en ligne à aucun agent", () => {
    expect(readFileSync("AGENTS.md", "utf8")).not.toMatch(/accord permanent/i);
  });
});

describe("carte du code", () => {
  it("mesure les signaux de qualité d'un fichier", () => {
    const s = codeSignals(
      [
        "const a: any = 1;",
        "// eslint-disable-next-line x -- raison",
        "// eslint-disable-next-line y",
        "// TODO plus tard",
        "x".repeat(201),
      ].join("\n"),
    );
    expect(s).toEqual({ any: 1, tsIgnore: 0, eslintDisable: 2, eslintDisableWithoutReason: 1, todo: 1, longLines: 1 });
  });

  it("compte les cas de test et lit le titre d'un document", () => {
    expect(
      countTestCases(`it("a", () => {});\n  test("b", () => {});\nit.each([1, 2])("c %s", () => {});\nsplit("x")`),
    ).toBe(3);
    expect(markdownTitle("intro\n# Titre du document\n## Sous-titre", "x.md")).toBe("Titre du document");
    expect(markdownTitle("sans titre", "x.md")).toBe("x.md");
  });

  it("décrit le dépôt réel : zones, modules, documents, version", () => {
    const map = buildCodeMap(process.cwd(), new Date("2026-12-15T12:00:00Z"));
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
    expect(map.version).toBe(pkg.version);
    expect(map.areas.map((a) => a.key)).toEqual([
      "ecrans",
      "public",
      "composants",
      "services",
      "base",
      "bibliotheques",
      "tests",
      "outils",
      "migrations",
      "docs",
    ]);
    expect(map.areas.every((a) => a.files > 0 && a.lines > 0)).toBe(true);
    expect(map.modules.some((m) => m.path === "/plateforme" && m.pages > 0)).toBe(true);
    expect(map.docs.map((d) => d.path)).toEqual(
      expect.arrayContaining(["README.md", "CONTRIBUTING.md", "docs/exploitation/RUNBOOK.md"]),
    );
    expect(map.measures.services).toBeGreaterThan(100);
    expect(map.measures.testCases).toBeGreaterThan(1000);
    expect(map.measures.tsIgnore).toBe(0);
  });

  it("lit le fichier produit, et renvoie null s'il manque ou s'il est invalide", async () => {
    const dir = mkdtempSync(join(tmpdir(), "code-map-"));
    expect(await loadCodeMap(join(dir, "absent.json"))).toBeNull();
    writeFileSync(join(dir, "faux.json"), JSON.stringify({ version: 1 }));
    expect(await loadCodeMap(join(dir, "faux.json"))).toBeNull();
    const map = buildCodeMap(process.cwd());
    writeFileSync(join(dir, "carte.json"), JSON.stringify(map));
    expect((await loadCodeMap(join(dir, "carte.json")))?.measures.sourceLines).toBe(map.measures.sourceLines);
  });
});

describe("note de qualité", () => {
  it("chaque évaluation note les dix axes entre 0 et 10", () => {
    for (const e of QUALITY_EVALUATIONS) {
      for (const a of QUALITY_AXES) {
        expect(e.scores[a.key]).toBeGreaterThanOrEqual(0);
        expect(e.scores[a.key]).toBeLessThanOrEqual(10);
      }
    }
  });

  it("retrouve la note de l'audit initial (67/100) et ne recule pas", () => {
    const totals = QUALITY_EVALUATIONS.map((e) => qualityScore(e.scores));
    expect(totals[0]).toBe(67);
    for (let i = 1; i < totals.length; i++) expect(totals[i]).toBeGreaterThanOrEqual(totals[i - 1]!);
  });
});
