/** Étudiant étranger : 964 heures par an depuis la délivrance du titre (R5221-26, C02-235). Données fictives. */
import { describe, expect, it } from "vitest";
import { studentYearStart } from "@/lib/team/student-hours";
import { WORK_PERMIT_TYPES, type WorkPermit } from "@/lib/team/work-permits";

const STUDENT = "VLS-TS* ou Carte de séjour « Étudiant »";
const permit = (o: Partial<WorkPermit> = {}): WorkPermit => ({
  type: STUDENT,
  number: null,
  validFrom: "2025-09-01",
  expiry: "2027-08-31",
  authorizationDate: null,
  pending: false,
  ...o,
});
const start = (list: WorkPermit[], today = "2026-07-01", kind = "cdi") => studentYearStart(list, kind, today);

describe("année des 964 heures", () => {
  it("12 mois depuis la délivrance, puis une nouvelle année (exemple de Service-Public)", () => {
    expect(start([permit()], "2026-08-31")).toBe("2025-09-01");
    expect(start([permit()], "2026-09-01")).toBe("2026-09-01");
    expect(start([permit({ validFrom: null })], "2026-08-31")).toBe("2025-09-01");
    expect(start([permit({ validFrom: null, expiry: null })])).toBeNull();
    expect(start([permit({ expiry: "2026-06-30" })])).toBeNull();
  });

  it("les intitulés étudiants de la liste sont reconnus, l'algérien suit sa propre règle", () => {
    const types = WORK_PERMIT_TYPES.map((t) => t.label).filter((l) => start([permit({ type: l })]));
    expect(types).toEqual([STUDENT, "VLS-TS* ou Carte de séjour « Étudiant – programme de mobilité »"]);
  });

  it("alternance, autorisation accordée ou autre titre valable : pas de limite ; un récépissé ne la lève pas", () => {
    expect(start([permit()], undefined, "apprentissage")).toBeNull();
    expect(start([permit({ authorizationDate: "2026-01-10" })])).toBeNull();
    expect(start([permit(), permit({ type: "Carte de résident" })])).toBeNull();
    expect(start([permit(), permit({ type: "Carte de résident", pending: true })])).toBe("2025-09-01");
    const receipt = WORK_PERMIT_TYPES.find((t) => t.label.startsWith("Récépissé"))!.label;
    expect(start([permit(), permit({ type: receipt })])).toBe("2025-09-01");
    expect(start([])).toBeNull();
  });
});
