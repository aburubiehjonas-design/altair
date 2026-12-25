import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/app/mon-planning/espace-actions", () => ({ switchMyCompanyAction: async () => null }));
vi.mock("@/components/ui/action-form", () => ({
  ActionForm: (p: { submit: string; hidden: Record<string, string> }) =>
    createElement("button", { value: p.hidden.organizationId }, p.submit),
}));
const { CompanySwitch } = await import("@/components/team/my-space/company-switch");

const show = (orgs: { id: string; name: string }[], current: string | null) =>
  renderToStaticMarkup(createElement(CompanySwitch, { orgs, current }));

/** Appli Planning, tour 35 : même compte dans deux sociétés. */
describe("Mon espace dans deux sociétés", () => {
  const a = { id: "a", name: "Brasserie A" };
  const b = { id: "b", name: "Bistrot B" };
  it("rien pour une seule société", () => expect(show([a], "a")).toBe(""));
  it("nomme la société ouverte et propose seulement l'autre", () => {
    const html = show([a, b], "a");
    expect(html).toContain("Brasserie A");
    expect(html).toContain('<button value="b">Bistrot B</button>');
    expect(html).not.toContain('value="a"');
  });
  it("le cadre est relu après le changement", () => {
    expect(readFileSync("src/app/mon-planning/espace-actions.ts", "utf8")).toContain(
      'revalidatePath("/mon-planning", "layout")',
    );
  });
});
