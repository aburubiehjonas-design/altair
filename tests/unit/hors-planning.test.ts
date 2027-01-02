import { expect, it } from "vitest";
import { horsPlanning } from "@/lib/team/hors-planning";

const fiche = (id: string, x = {}) => ({
  id,
  firstName: id,
  lastName: "Fictif",
  archivedAt: null,
  planningHidden: false,
  ...x,
});

it("dit qui n'est pas au planning : sans contrat, ou contrat à venir (tour 255)", () => {
  const r = horsPlanning(
    [
      fiche("zoe"),
      fiche("ivan"),
      fiche("parti", { archivedAt: new Date(0) }),
      fiche("cache", { planningHidden: true }),
    ],
    [
      { employeeId: "zoe", startDate: "2027-02-01" },
      { employeeId: "zoe", startDate: "2027-01-04" },
      { employeeId: "parti", startDate: "2027-01-05" },
    ],
    "2027-01-03",
  );
  expect(r).toEqual({
    effectif: 3,
    sansContrat: [{ id: "ivan", firstName: "ivan", lastName: "Fictif" }],
    prochain: "2027-01-04",
  });
  expect(horsPlanning([], [], "2027-01-03")).toEqual({ effectif: 0, sansContrat: [], prochain: null });
});
