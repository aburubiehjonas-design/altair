import { describe, expect, it } from "vitest";
import { repasDuMoment } from "@/lib/haccp/service-time";

describe("C01-207 : repas du personnel proposé à l'ouverture de la page", () => {
  it.each([
    ["2026-12-24T11:00:00Z", "2026-12-24", "midi"],
    ["2026-12-24T19:30:00Z", "2026-12-24", "soir"],
    ["2026-12-24T23:30:00Z", "2026-12-24", "soir"], // 0 h 30 à Paris le 25 : fermeture du 24
    ["2026-12-25T02:59:00Z", "2026-12-24", "soir"],
    ["2026-12-25T03:00:00Z", "2026-12-25", "midi"],
  ])("%s", (at, day, service) => {
    expect(repasDuMoment(new Date(at))).toEqual({ day, service });
  });
});
