/** C02-061 : échéances d'entretien d'un salarié réembauché, ou passé de CDD à CDI. Données fictives. */
import { describe, expect, it } from "vitest";
import { employedSince } from "@/lib/team/leave";
import { reviewsDue } from "@/lib/team/development";

const T = "2026-12-24";
type C = Parameters<typeof employedSince>[0][number];
const c = (startDate: string, endDate: string | null, kind = "cdi") =>
  ({ kind, startDate, endDate, weeklyHours: "35" }) as unknown as C;
const done = (doneOn: string, kind = "professionnel") => ({
  id: doneOn,
  kind,
  status: "realise",
  doneOn,
  scheduledOn: null,
});

describe("entretiens et réembauche", () => {
  it("début de l'emploi : CDD puis CDI le lendemain, coupure, contrat à venir", () => {
    expect(employedSince([c("2024-03-01", "2024-08-31", "cdd"), c("2024-09-01", null)], T)).toBe("2024-03-01");
    expect(employedSince([c("2024-03-01", "2024-08-31", "cdd"), c("2026-09-01", null)], T)).toBe("2026-09-01");
    expect(employedSince([c("2026-02-01", null), c("2027-02-01", null)], T)).toBe("2026-02-01");
    expect(employedSince([], T)).toBeNull();
  });

  it("un entretien de l'emploi précédent ne repousse pas le premier de 4 ans", () => {
    const pro = (from: string, d: string) => reviewsDue(from, [done(d)], T).find((x) => x.kind === "professionnel")!;
    expect(pro("2026-09-01", "2024-06-01").dueOn).toBe("2027-09-01");
    // Pendant le CDD qui a précédé le CDI sans coupure : il compte.
    expect(pro("2024-03-01", "2024-06-01").dueOn).toBe("2028-06-01");
  });

  it("l'état des lieux se compte sur l'emploi en cours", () => {
    const due = reviewsDue("2019-03-01", [done("2018-01-10", "etat_des_lieux")], T);
    expect(due.find((x) => x.kind === "etat_des_lieux")!.dueOn).toBe("2027-03-01");
  });
});
