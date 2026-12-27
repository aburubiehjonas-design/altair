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
  cancelled: false,
});
type Known = Parameters<typeof GroupRequests>[0]["known"];
const page = (l: Lead, taken = new Map<string, string>(), known: Known = new Map()) =>
  renderToStaticMarkup(
    <GroupRequests
      leads={[l]}
      manage={false}
      today="2026-12-27"
      book={{ est: "e" }}
      closed={new Set()}
      taken={taken}
      known={known}
      focus={null}
    />,
  );

it("une demande ouverte dont le jour est passé le dit, une demande du jour ou classée non (C04-308)", () => {
  expect(page(lead("a", "nouveau", "2026-12-26"))).toContain("data-lead-past");
  expect(page(lead("b", "contacte", "2026-12-26"))).toContain("data-lead-past");
  expect(page(lead("c", "nouveau", "2026-12-27"))).not.toContain("data-lead-past");
  expect(page(lead("d", "gagne", "2026-12-26"))).not.toContain("data-lead-past");
  expect(page(lead("e", "nouveau", null))).not.toContain("data-lead-past");
});

it("une demande en cours dit ce qui est déjà pris ce jour-là (C04-325)", () => {
  const taken = new Map([["2026-12-30", "24 couverts en réservation"]]);
  expect(page(lead("a", "nouveau", "2026-12-30"), taken)).toContain("Déjà ce jour-là : 24 couverts en réservation.");
  expect(page(lead("b", "nouveau", "2026-12-29"), taken)).not.toContain("data-lead-taken");
  expect(page(lead("c", "perdu", "2026-12-30"), taken)).not.toContain("data-lead-taken");
});

it("un groupe accepté puis annulé dans les réservations le dit (C04-326)", () => {
  expect(page(lead("a", "gagne", "2026-12-30"))).toContain("Noter la réservation");
  const gone = page({ ...lead("b", "gagne", "2026-12-30"), cancelled: true });
  expect(gone).toContain("Sa réservation a été annulée.");
  expect(gone).toContain("La noter de nouveau");
});

it("un client connu est dit avec son allergie, ou seulement l'allergie quand sa fiche est fermée (C04-330)", () => {
  const l = lead("a", "nouveau", "2026-12-30");
  const file = { id: "c", name: "Anna Fictive", visits: 4, vip: true, allergies: "Arachide" };
  const html = page(l, undefined, new Map([["a", { file, allergyHidden: false }]]));
  expect(html).toContain("Allergies : Arachide");
  expect(html).toMatch(/href="\/clients\/c"[^>]*>Anna Fictive<\/a>, VIP, 4 visites\./);
  const closed = page(l, undefined, new Map([["a", { file: null, allergyHidden: true }]]));
  expect(closed).toContain("Une allergie est notée pour ce contact");
  expect(closed).not.toContain("data-lead-client");
  expect(page(l)).not.toMatch(/data-lead-(client|allerg)/);
});
