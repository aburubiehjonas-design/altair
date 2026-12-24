import { describe, expect, it } from "vitest";
import { publishedForTeam } from "@/lib/team/planning";

describe("service publié pour son équipe (C02-107)", () => {
  const at = new Date("2026-12-01T10:00:00Z");
  it("brouillon, toutes les équipes, ou une partie seulement", () => {
    expect(publishedForTeam(null, "Salle")).toBe(false);
    expect(publishedForTeam({ publishedAt: null, publishedTeams: null }, "Salle")).toBe(false);
    expect(publishedForTeam({ publishedAt: at, publishedTeams: null }, "Salle")).toBe(true);
    expect(publishedForTeam({ publishedAt: at, publishedTeams: ["Salle"] }, "Salle")).toBe(true);
    expect(publishedForTeam({ publishedAt: at, publishedTeams: ["Salle"] }, "Cuisine")).toBe(false);
  });
});
