import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RELEASES, formatReleaseDate, loadVersionFiles } from "@/lib/releases";
import { ARCHIVED_RELEASES } from "@/lib/releases/archive";

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
const changelog = readFileSync("CHANGELOG.md", "utf8");
const cmp = (a: string, b: string) => {
  const x = a.split(".").map(Number),
    y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

describe("page Nouveautés", () => {
  it("la version publiée (package.json) est la première note", () => {
    expect(RELEASES[0]?.version).toBe(pkg.version);
  });
  it("chaque version figée existe aussi dans CHANGELOG.md", () => {
    for (const r of ARCHIVED_RELEASES) expect(changelog).toContain(`## [${r.version}]`);
  });
  it("chaque fiche de versions/ se lit, porte son nom et suit les versions figées", () => {
    const files = loadVersionFiles();
    const archived = new Set<string>(ARCHIVED_RELEASES.map((r) => r.version));
    for (const f of files) {
      expect(archived.has(f.note.version), `${f.note.version} déjà dans archive.ts`).toBe(false);
      expect(cmp(f.note.version, ARCHIVED_RELEASES[0]!.version)).toBeGreaterThan(0);
    }
    expect(RELEASES.length).toBe(files.length + ARCHIVED_RELEASES.length);
  });
  it("les versions figées ne bougent plus (nouvelles versions : versions/<version>.md)", () => {
    expect(ARCHIVED_RELEASES[0]!.version).toBe("0.643.1");
    expect(/^## \[([^\]]+)\]/m.exec(changelog)?.[1]).toBe("0.643.1");
  });
  it("versions uniques, de la plus récente à la plus ancienne, dates valides", () => {
    for (let i = 1; i < RELEASES.length; i++)
      expect(cmp(RELEASES[i - 1]!.version, RELEASES[i]!.version)).toBeGreaterThan(0);
    for (const r of RELEASES) {
      expect(r.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.highlights.length).toBeGreaterThan(0);
    }
  });
  it("date affichée en français", () => {
    expect(formatReleaseDate("2026-11-28")).toBe("28 novembre 2026");
  });
});

describe("Nouveautés par palier et par page", () => {
  it("regroupe par dizaine de versions, dans l'ordre", async () => {
    const { groupReleasesByTier } = await import("@/lib/releases");
    const note = (version: string, date: string) => ({ version, date, title: version, highlights: [{ text: "x" }] });
    const tiers = groupReleasesByTier([
      note("0.252.0", "2026-12-07"),
      note("0.250.0", "2026-12-06"),
      note("0.249.0", "2026-12-05"),
      note("0.240.0", "2026-12-01"),
      note("0.99.0", "2026-11-30"),
      note("0.9.0", "2026-11-28"),
    ]);
    expect(tiers.map((t) => t.label)).toEqual([
      "Versions 0.250 à 0.259",
      "Versions 0.240 à 0.249",
      "Versions 0.90 à 0.99",
      "Versions 0.0 à 0.9",
    ]);
    expect(tiers[0]).toMatchObject({ from: "2026-12-06", to: "2026-12-07" });
    expect(tiers[1]!.releases.map((r) => r.version)).toEqual(["0.249.0", "0.240.0"]);
  });
  it("toutes les versions sont présentes une seule fois, 10 paliers par page", async () => {
    const { groupReleasesByTier, paginateReleaseTiers } = await import("@/lib/releases");
    const tiers = groupReleasesByTier(RELEASES);
    expect(tiers.flatMap((t) => t.releases).length).toBe(RELEASES.length);
    const p1 = paginateReleaseTiers(tiers, undefined);
    expect(p1.page).toBe(1);
    expect(p1.tiers.length).toBe(Math.min(10, tiers.length));
    expect(p1.pages).toBe(Math.ceil(tiers.length / 10));
    expect(paginateReleaseTiers(tiers, "999").page).toBe(p1.pages);
    expect(paginateReleaseTiers(tiers, "abc").page).toBe(1);
    expect(paginateReleaseTiers(tiers, "-3").page).toBe(1);
  });
});
