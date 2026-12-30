/** C12-142 : un arrêt maladie masqué (« Absent ») ne se devine pas dans le détail des congés. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { AbsencesComptees } from "@/app/(app)/equipe/conges/[id]/absences-et-repos";
import type { Compteurs, Detail } from "@/app/(app)/equipe/conges/[id]/conges-commun";
import { PeriodeAcquisition } from "@/app/(app)/equipe/conges/[id]/periode-acquisition";

const periode = (eligibleDays: string | null, reducedDays: string | null): Compteurs["periods"][number] => ({
  start: "2026-06-01",
  end: "2027-05-31",
  closed: false,
  carriedIn: "0.00",
  adjustmentsPrev: "0.00",
  availablePrev: "0.00",
  acquired: "2.40",
  acquiredRaw: "2.40",
  keptByWeeks: "0.00",
  adjustmentsCur: "0.00",
  rounded: false,
  capped: false,
  takenFromPrev: "0.00",
  takenFromCur: "0.00",
  carriedOut: "2.40",
  months: [{ month: "2026-10", acquired: "2.40", eligibleDays, days: 31, reducedDays }],
});
const absence = (kind: string) =>
  ({ id: kind, date: "2026-10-20", kind, part: "journee" }) as unknown as Detail["leaves"][number];
const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe("détail des congés, motif d'absence réservé", () => {
  it("jours retenus et réduits : montrés aux RH, colonnes absentes pour les autres", () => {
    const rh = html(<PeriodeAcquisition p={periode("30.60", "2.00")} />);
    expect(rh).toContain("Jours retenus");
    expect(rh).toContain("Jours réduits");
    const chef = html(<PeriodeAcquisition p={periode(null, null)} />);
    expect(chef).not.toMatch(/Jours retenus|Jours réduits/);
    expect(chef).toContain("2,4 j");
  });

  it("liste des absences : « Absent » n'est plus suivi de la règle des arrêts maladie", () => {
    const chef = html(<AbsencesComptees leaves={[absence("absent")]} unit="ouvrables" today="2026-11-30" />);
    expect(chef).toContain("motif réservé à la direction et aux RH");
    expect(chef).not.toContain("acquisition réduite");
    const rh = html(<AbsencesComptees leaves={[absence("maladie")]} unit="ouvrables" today="2026-11-30" />);
    expect(rh).toContain("acquisition réduite (2 j/mois)");
  });
});
