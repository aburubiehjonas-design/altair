import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/app/(app)/groupes/actions", () => ({ leadStageAction: async () => ({ status: "idle" }) }));
import { GroupRequests } from "@/app/(app)/groupes/requests";

type Lead = Parameters<typeof GroupRequests>[0]["leads"][number];
const lead = (id: string, stage: Lead["stage"], eventDate: string | null): Lead => ({
  id,
  title: "Repas de fin d'année",
  eventKind: "autre",
  eventDate,
  guests: 20,
  contactName: "Client fictif",
  company: null,
  email: null,
  phone: null,
  notes: null,
  source: null,
  stage,
  createdAt: new Date("2026-12-01T10:00:00Z"),
  noted: false,
});
const page = (l: Lead) =>
  renderToStaticMarkup(
    <GroupRequests leads={[l]} manage={false} today="2026-12-27" book={null} closed={new Set()} focus={null} />,
  );

it("une demande ouverte dont le jour est passé le dit, une demande du jour ou classée non (C04-308)", () => {
  expect(page(lead("a", "nouveau", "2026-12-26"))).toContain("data-lead-past");
  expect(page(lead("b", "contacte", "2026-12-26"))).toContain("data-lead-past");
  expect(page(lead("c", "nouveau", "2026-12-27"))).not.toContain("data-lead-past");
  expect(page(lead("d", "gagne", "2026-12-26"))).not.toContain("data-lead-past");
  expect(page(lead("e", "nouveau", null))).not.toContain("data-lead-past");
});
