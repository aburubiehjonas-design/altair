import { describe, expect, it } from "vitest";
import { nextServiceOn } from "@/lib/ops/rules";

const v = (kind: string, performedOn: string, nextDueOn: string | null = null) => ({ kind, performedOn, nextDueOn });
const none = { serviceEveryMonths: null, installedOn: null };

describe("prochain entretien d'un équipement", () => {
  it("rien de noté : la périodicité part de la mise en service, sinon aucune date", () => {
    expect(nextServiceOn([], none)).toBeNull();
    expect(nextServiceOn([], { serviceEveryMonths: 6, installedOn: null })).toBeNull();
    expect(nextServiceOn([], { serviceEveryMonths: 6, installedOn: "2026-01-31" })).toBe("2026-07-31");
  });
  it("une réparation ne repousse pas l'entretien", () => {
    const sheet = { serviceEveryMonths: 6, installedOn: "2026-01-10" };
    expect(nextServiceOn([v("curative", "2026-06-01")], sheet)).toBe("2026-07-10");
    expect(nextServiceOn([v("curative", "2026-06-01"), v("preventive", "2026-03-01")], sheet)).toBe("2026-09-01");
  });
  it("la date la plus proche l'emporte entre l'entretien et le contrôle", () => {
    const done = [v("reglementaire", "2026-05-01", "2028-05-01"), v("preventive", "2026-04-01", "2026-10-01")];
    expect(nextServiceOn(done, none)).toBe("2026-10-01");
  });
  it("une date honorée ne compte plus, même sans date suivante notée", () => {
    const old = v("preventive", "2026-01-01", "2026-06-01");
    expect(nextServiceOn([v("preventive", "2026-05-20"), old], none)).toBeNull();
    expect(nextServiceOn([v("reglementaire", "2026-06-02"), old], none)).toBeNull();
    expect(nextServiceOn([v("reglementaire", "2026-05-20"), old], none)).toBe("2026-06-01");
    expect(nextServiceOn([v("curative", "2026-06-10"), old], none)).toBe("2026-06-01");
  });
});
