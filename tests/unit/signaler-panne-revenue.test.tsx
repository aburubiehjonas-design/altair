/** Audit 360°, chantier 06, tour 107 (C06-273) : une panne réparée depuis peu se rouvre au lieu d'être signalée à neuf. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ISSUE_SEVERITIES } from "@/lib/ops/rules";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/maintenance/panne" }));

const four = { id: "four", name: "Four", location: null };
const panne = (id: string, title: string, repaired: string | null) => ({
  id,
  equipmentId: "four",
  title,
  reported: "20/12/2026",
  repaired,
});

it("sépare la panne en cours de celle qui vient d'être réparée", async () => {
  const { IssueForm } = await import("@/app/(app)/maintenance/forms");
  const html = renderToStaticMarkup(
    <IssueForm
      establishmentId="e"
      equipment={[four]}
      severities={ISSUE_SEVERITIES}
      selected="four"
      known={[panne("p1", "Porte dégondée", null), panne("p2", "Ne chauffe plus", "24/12/2026")]}
    />,
  );
  expect(html).toContain("Déjà signalé pour cet équipement");
  expect(html).toContain("Porte dégondée, le 20/12/2026");
  expect(html).toMatch(/href="\/maintenance\/pannes\/p2"[^>]*>\s*Rouvrir « Ne chauffe plus », réparée le 24\/12\/2026/);
});
