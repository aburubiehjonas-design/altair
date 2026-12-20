// Lot D « rachat » (v0.668) : déménagement d'ALTAIR sur un serveur à lui, préparé (rien n'est déménagé).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const script = "deploy/demenagement.sh";

describe("déménagement d'ALTAIR", () => {
  it("le script est valide, envoyé au serveur et décrit dans la procédure", () => {
    execFileSync("bash", ["-n", script]);
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    expect(ci).toContain("deploy/demenagement.sh");
    expect(ci).toContain("/opt/altair/demenagement.sh");
    const doc = readFileSync("docs/exploitation/SEPARATION_HEBERGEMENT.md", "utf8");
    for (const mode of ["inventaire", "comparer", "verifier-cible"]) expect(doc).toContain(`demenagement.sh ${mode}`);
  });

  it("ne lit la base qu'en lecture et ne touche jamais à Klencio", () => {
    const s = readFileSync(script, "utf8")
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join("\n");
    expect(s).not.toMatch(/\b(DELETE|UPDATE|INSERT|DROP|TRUNCATE|ALTER)\b/);
    expect(s).not.toMatch(/nginx|klencio-maj|\/etc\//i);
  });

  it("compare deux inventaires : identiques = 0, écarts listés sinon", () => {
    const d = mkdtempSync(path.join(tmpdir(), "demenagement-"));
    const f = (n: string, t: string) => {
      writeFileSync(path.join(d, n), t);
      return path.join(d, n);
    };
    const a = f("a.tsv", "organizations\t3\n__migrations\t280\n");
    const b = f("b.tsv", "__migrations\t280\norganizations\t3\n");
    const c = f("c.tsv", "organizations\t2\n__migrations\t280\nusers\t5\n");
    expect(execFileSync("bash", [script, "comparer", a, b], { encoding: "utf8" })).toContain("Identiques");
    let out = "";
    try {
      execFileSync("bash", [script, "comparer", a, c], { encoding: "utf8" });
    } catch (e) {
      out = String((e as { stdout?: string }).stdout ?? "");
    }
    expect(out).toContain("organizations\t3\t2");
    expect(out).toContain("users\t(absente)\t5");
  });
});
