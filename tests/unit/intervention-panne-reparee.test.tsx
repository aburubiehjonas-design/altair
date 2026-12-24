import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock(
  "@/app/(app)/maintenance/actions",
  () => new Proxy({}, { get: (_, k) => (k === "then" ? undefined : async () => ({})), has: () => true }),
);
const { InterventionForm } = await import("@/app/(app)/maintenance/forms");

/** C06-118 : une visite notée après la réparation reste reliée à sa panne, sinon son coût s'ajoute à celui de la facture. */
describe("intervention notée depuis une panne", () => {
  const html = (repaired: boolean) =>
    renderToStaticMarkup(
      <InterventionForm
        equipment={[{ id: "e1", name: "Four" }]}
        kinds={[{ code: "curative", label: "Réparation" }]}
        issueId="p1"
        repaired={repaired}
        today="2026-12-24"
      />,
    );
  it("est toujours reliée à la panne", () => {
    for (const r of [true, false]) expect(html(r)).toContain('name="issueId" value="p1"');
  });
  it("ne propose de clore que la panne encore ouverte", () => {
    expect(html(false)).toContain('name="resolveIssue"');
    expect(html(true)).not.toContain('name="resolveIssue"');
  });
});
