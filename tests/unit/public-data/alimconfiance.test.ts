import { describe, expect, it } from "vitest";
import { alimconfianceUrl, cleanSiret, parseAlimconfiance } from "@/lib/public-data/alimconfiance";

/** Ligne réelle du jeu export_alimconfiance (appel du 21/12/2026), champs utiles. */
const REAL = {
  results: [
    {
      numero_inspection: "26-006344-1",
      siret: "94142505000023",
      date_inspection: "2026-01-22T00:00:00+00:00",
      app_code_synthese_eval_sanit: 2,
      synthese_eval_sanit: "Satisfaisant",
      libelle_etablissement: "HAVANART",
      adresse_activite: "30 COURS GRANDVAL",
      code_postal: "20000",
      libelle_commune: "Ajaccio",
    },
    { numero_inspection: "x", siret: "123", date_inspection: "2026-01-22", app_code_synthese_eval_sanit: 2 },
    { numero_inspection: "y", siret: "94142505000023", date_inspection: "2026-01-22", app_code_synthese_eval_sanit: 9 },
  ],
};

describe("Alim'confiance", () => {
  it("lit un contrôle publié et ignore les lignes incomplètes", () => {
    expect(parseAlimconfiance(REAL)).toEqual([
      {
        inspectionNumber: "26-006344-1",
        siret: "94142505000023",
        inspectedOn: "2026-01-22",
        level: 2,
        levelLabel: "Satisfaisant",
        publishedName: "HAVANART",
        publishedAddress: "30 COURS GRANDVAL, 20000 Ajaccio",
      },
    ]);
    expect(parseAlimconfiance({})).toEqual([]);
  });

  it("cherche par SIRET exact seulement", () => {
    expect(cleanSiret("941 425 050 00023")).toBe("94142505000023");
    expect(cleanSiret("94142505")).toBeNull();
    const u = new URL(alimconfianceUrl("94142505000023"));
    expect(u.hostname).toBe("dgal.opendatasoft.com");
    expect(u.searchParams.get("where")).toBe('siret="94142505000023"');
  });
});

import { distanceM, parisEventsUrl, parseParisEvents } from "@/lib/public-data/paris-events";

describe("Que faire à Paris : événements à proximité", () => {
  const center = { lat: 48.8566, lng: 2.3522 };
  const base = {
    lat_lon: { lat: 48.8576, lon: 2.3532 },
    url: "https://www.paris.fr/evenements/x",
    qfap_tags: "Concert",
  };
  it("garde les événements ponctuels à moins de 1 km, ignore les longs et les lointains", () => {
    const evs = parseParisEvents(
      {
        results: [
          {
            ...base,
            id: 1,
            title: "Concert",
            date_start: "2026-12-23T21:00:00+00:00",
            date_end: "2026-12-23T23:00:00+00:00",
            address_name: "Le Baiser Salé",
          },
          {
            ...base,
            id: 2,
            title: "Exposition",
            date_start: "2026-12-01T00:00:00+00:00",
            date_end: "2027-06-30T00:00:00+00:00",
          },
          {
            ...base,
            id: 3,
            title: "Loin",
            date_start: "2026-12-23T21:00:00+00:00",
            date_end: "2026-12-23T23:00:00+00:00",
            lat_lon: { lat: 48.9, lon: 2.4 },
          },
          {
            ...base,
            id: 4,
            title: "Lien douteux",
            date_start: "2026-12-24T21:00:00+00:00",
            date_end: "2026-12-24T23:00:00+00:00",
            url: "javascript:alert(1)",
          },
        ],
      },
      center.lat,
      center.lng,
    );
    expect(evs.map((e) => e.title)).toEqual(["Concert", "Lien douteux"]);
    expect(evs[0]!.distanceM).toBeGreaterThan(100);
    expect(evs[0]!.distanceM).toBeLessThan(200);
    expect(evs[1]!.url).toBeNull();
  });
  it("distance et requête", () => {
    expect(distanceM(48.8566, 2.3522, 48.8566, 2.3522)).toBe(0);
    expect(
      new URL(parisEventsUrl("48.8566", "2.3522", "2026-12-22", "2027-01-12")).searchParams.get("where"),
    ).toContain("within_distance(lat_lon, geom'POINT(2.3522 48.8566)', 1km)");
  });
});
