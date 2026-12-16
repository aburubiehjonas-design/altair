import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// v0.506 : les rappels alimentaires des 30 derniers jours s'affichent 5 par page (demande de Jonas, 16/12/2026).
describe("HACCP Rappels : pagination des rappels récents", () => {
  const src = readFileSync("src/app/(app)/haccp/rappels/page.tsx", "utf8");
  it("5 rappels par page avec le Pager commun", () => {
    expect(src).toMatch(/const RECALLS_PER_PAGE = 5;/);
    expect(src).toContain("<Pager page={page} pages={pages}");
    expect(src).toContain("pageRows.map(");
    expect(src).not.toContain("data.recent.map(");
  });
  it("la page suivante garde l'établissement et la recherche", () => {
    expect(src).toMatch(/u\.set\("e", est\.id\)/);
    expect(src).toMatch(/if \(q\) u\.set\("q", q\)/);
  });
});
