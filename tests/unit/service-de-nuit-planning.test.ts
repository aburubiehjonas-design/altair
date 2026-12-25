import { describe, expect, it } from "vitest";
import { runningNightShift } from "@/lib/team/night-shift";

const dimanche = { date: "2026-12-27", startTime: "18:30", endTime: "02:00" };

describe("Mon planning après minuit : service en cours", () => {
  it("retrouve le service de la veille tant qu'il n'est pas fini", () => {
    expect(runningNightShift([dimanche], "2026-12-28", "00:45")).toBe(dimanche);
    expect(runningNightShift([dimanche], "2026-12-28", "01:59")).toBe(dimanche);
    expect(runningNightShift([dimanche], "2026-12-28", "02:00")).toBeNull();
  });

  it("ignore un service du soir fini, un service fini à minuit et un autre jour", () => {
    expect(runningNightShift([{ ...dimanche, endTime: "23:00" }], "2026-12-28", "00:10")).toBeNull();
    expect(runningNightShift([{ ...dimanche, endTime: "00:00" }], "2026-12-28", "00:00")).toBeNull();
    expect(runningNightShift([dimanche], "2026-12-29", "00:45")).toBeNull();
    expect(runningNightShift([dimanche], "2026-12-27", "00:45")).toBeNull();
  });

  it("passe le changement de mois et d'année", () => {
    const reveillon = { date: "2026-12-31", startTime: "18:00", endTime: "04:00" };
    expect(runningNightShift([reveillon], "2027-01-01", "03:30")).toBe(reveillon);
  });
});
