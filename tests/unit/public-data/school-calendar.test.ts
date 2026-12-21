import { describe, expect, it } from "vitest";
import fixture from "../../fixtures/calendrier-scolaire-api-2026-12-21.json";
import { parseSchoolCalendar, parisDay } from "@/lib/public-data/school-calendar";
import { SCHOOL_HOLIDAYS } from "@/lib/forecast/calendar";

describe("calendrier scolaire publié (API data.education.gouv.fr, réponse réelle du 21/12/2026)", () => {
  const periods = parseSchoolCalendar(fixture);

  it("convertit les horodatages UTC en jours de Paris", () => {
    expect(parisDay("2027-10-22T22:00:00+00:00")).toBe("2027-10-23");
    expect(parisDay("2027-11-07T23:00:00+00:00")).toBe("2027-11-08");
    expect(parisDay("n'importe quoi")).toBeNull();
  });

  it("redonne exactement la table intégrée pour 2026-2027 (sauf l'été estimé) et 2027-2028", () => {
    const table = SCHOOL_HOLIDAYS.filter((h) => h.from >= "2026-09-01" && h.from <= "2028-08-31").flatMap((h) =>
      h.zones.map((z) => `${z}|${h.label}|${h.from}|${h.to}`),
    );
    const api = periods.filter((p) => !p.endEstimated).map((p) => `${p.zone}|${p.label}|${p.from}|${p.to}`);
    // Été 2028 : seule la date de début est publiée (fin estimée) ; la table intégrée a la même date de début.
    const tableSansEte2028 = table.filter((t) => !t.includes("Vacances d'été|2028"));
    expect(api.sort()).toEqual(tableSansEte2028.sort());
    const ete = periods.filter((p) => p.endEstimated);
    expect(ete.map((p) => `${p.zone}|${p.from}|${p.to}`)).toEqual([
      "A|2028-07-05|2028-08-31",
      "B|2028-07-05|2028-08-31",
      "C|2028-07-05|2028-08-31",
    ]);
  });

  it("ignore les zones hors métropole, les enseignants et une réponse vide", () => {
    expect(
      parseSchoolCalendar({
        results: [
          {
            zones: "Corse",
            description: "Vacances de Noël",
            start_date: "2027-12-17T23:00:00+00:00",
            end_date: "2028-01-02T23:00:00+00:00",
            annee_scolaire: "2027-2028",
          },
        ],
      }),
    ).toEqual([]);
    expect(parseSchoolCalendar(null)).toEqual([]);
    expect(parseSchoolCalendar({ results: "x" })).toEqual([]);
  });
});
