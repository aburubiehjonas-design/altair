import { describe, expect, it } from "vitest";
import { CAMPAIGN_TEMPLATES, mergeContacts } from "@/lib/marketing/rules";

const row = (o: object) => ({
  email: "a@example.com",
  firstName: null as string | null,
  vip: false,
  tags: [] as string[],
  birthday: null as string | null,
  visits: 1,
  firstVisit: null as string | null,
  lastVisit: null as string | null,
  tracking: true,
  loyalty: null as { available: number; toNext: number } | null,
  ...o,
});

describe("newsletter (tour 22)", () => {
  it("fiches à la même adresse réunies ; un refus de mesure l'emporte", () => {
    const [m, other] = mergeContacts(
      [
        row({ firstName: "Léa", lastVisit: "2026-05-02", firstVisit: "2026-05-02", tags: ["bar"] }),
        row({ vip: true, visits: 2, lastVisit: "2026-11-29", firstVisit: "2026-01-02", tags: ["bar", "vin"] }),
        row({ tracking: false, loyalty: { available: 0, toNext: 1 }, birthday: "1990-02-03" }),
        row({ email: "b@example.com" }),
      ],
      (x) => x.email,
    );
    expect(m).toEqual({
      upcoming: false,
      solicited: [],
      email: "a@example.com",
      firstName: "Léa",
      vip: true,
      tags: ["bar", "vin"],
      birthday: "1990-02-03",
      visits: 4,
      firstVisit: "2026-01-02",
      lastVisit: "2026-11-29",
      tracking: false,
      loyalty: { available: 0, toNext: 1 },
    });
    expect(other).toEqual(row({ email: "b@example.com" }));
  });
  it("les modèles n'affirment rien qu'ALTAIR ne sait pas, ni un accord au masculin", () => {
    expect(JSON.stringify(CAMPAIGN_TEMPLATES)).not.toMatch(/carte a (?:évolué|changé)|être venu\b|vous avons pas vu\b/);
  });
});
