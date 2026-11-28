import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RELEASES, formatReleaseDate } from "@/lib/releases";

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
const changelog = readFileSync("CHANGELOG.md", "utf8");
const cmp = (a: string, b: string) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) - (y[i] ?? 0); return 0; };

describe("page Nouveautés", () => {
  it("la version publiée (package.json) est la première note", () => {
    expect(RELEASES[0]?.version).toBe(pkg.version);
  });
  it("chaque note existe aussi dans CHANGELOG.md", () => {
    for (const r of RELEASES) expect(changelog).toContain(`## [${r.version}]`);
  });
  it("versions uniques, de la plus récente à la plus ancienne, dates valides", () => {
    for (let i = 1; i < RELEASES.length; i++) expect(cmp(RELEASES[i - 1]!.version, RELEASES[i]!.version)).toBeGreaterThan(0);
    for (const r of RELEASES) { expect(r.date).toMatch(/^\d{4}-\d{2}-\d{2}$/); expect(r.highlights.length).toBeGreaterThan(0); }
  });
  it("date affichée en français", () => {
    expect(formatReleaseDate("2026-11-28")).toBe("28 novembre 2026");
  });
});
