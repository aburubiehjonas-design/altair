import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlanningMenuRail } from "@/app/(app)/planning/menu-rail";

const url = vi.hoisted(() => ({ path: "/planning", query: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => url.path,
  useSearchParams: () => new URLSearchParams(url.query),
}));
const html = (path: string, query = "") => {
  Object.assign(url, { path, query });
  return renderToStaticMarkup(<PlanningMenuRail />);
};

describe("planning sur tablette couchée (C10-072)", () => {
  it("la semaine annonce le menu en icônes avant la grille ; les autres vues et pages non", () => {
    expect(html("/planning")).toContain("data-planning-week");
    expect(html("/planning", "semaine=2026-12-21")).toContain("data-planning-week");
    for (const vue of ["jour", "heures", "mois"]) expect(html("/planning", `vue=${vue}`)).toBe("");
    expect(html("/planning/modeles")).toBe("");
  });
  it("le repère part avant le menu, et le menu ne s'anime qu'au clic", () => {
    expect(readFileSync("src/app/(app)/active-sidebar.tsx", "utf8")).toMatch(/<PlanningMenuRail \/>\s*<Sidebar /);
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toContain(":root[data-nav-anime] .app-grid { transition: grid-template-columns");
    expect(css.match(/transition: grid-template-columns/g)).toHaveLength(1);
  });
});
