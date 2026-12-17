import { describe, expect, it } from "vitest";
import { planPartnerAction } from "@/lib/reservations/partners";
import { parsePartnerBookingsCsv, PARTNER_CSV_EXAMPLE } from "@/lib/imports/partner-bookings-csv";
import { mockBookings, partnerAdapter, partnerUnavailableReason } from "@/lib/integrations/booking-partners";

const b = (
  o: Partial<{
    state: "confirmee" | "en_attente" | "annulee" | "no_show";
    day: string;
    time: string;
    covers: number;
  }> = {},
) => ({ state: "confirmee" as const, day: "2026-12-05", time: "20:00", covers: 4, ...o });
const ex = (status: string, o: Partial<{ day: string; time: string; covers: number }> = {}) => ({
  id: "x",
  status,
  day: "2026-12-05",
  time: "20:00",
  covers: 4,
  ...o,
});

describe("rapprochement des réservations des plateformes", () => {
  it("création, sauf si déjà annulée", () => {
    expect(planPartnerAction(null, b()).kind).toBe("create");
    expect(planPartnerAction(null, b({ state: "en_attente" })).kind).toBe("create");
    expect(planPartnerAction(null, b({ state: "annulee" })).kind).toBe("skip");
  });
  it("modification, annulation, non-venue, réouverture", () => {
    expect(planPartnerAction(ex("confirmee"), b()).kind).toBe("unchanged");
    expect(planPartnerAction(ex("confirmee"), b({ covers: 6 })).kind).toBe("update");
    expect(planPartnerAction(ex("confirmee"), b({ state: "annulee" })).kind).toBe("cancel");
    expect(planPartnerAction(ex("annulee"), b({ state: "annulee" })).kind).toBe("unchanged");
    expect(planPartnerAction(ex("confirmee"), b({ state: "no_show" })).kind).toBe("no_show");
    expect(planPartnerAction(ex("annulee"), b()).kind).toBe("reopen");
  });
  it("le service en salle reste maître", () => {
    expect(planPartnerAction(ex("arrivee"), b({ state: "annulee" })).kind).toBe("skip");
    expect(planPartnerAction(ex("terminee"), b({ covers: 8 })).kind).toBe("unchanged");
  });
});

describe("fichier de secours (format pivot)", () => {
  it("lit l'exemple", () => {
    const r = parsePartnerBookingsCsv(PARTNER_CSV_EXAMPLE);
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => [x.partner, x.externalRef, x.state, x.covers])).toEqual([
      ["thefork", "TF-48213", "confirmee", 4],
      ["opentable", "OT-9921", "annulee", 2],
    ]);
  });
  it("accepte JJ/MM/AAAA, 20h30 et les alias d'en-têtes", () => {
    const r = parsePartnerBookingsCsv(
      "Plateforme,Référence,Date,Heure,Personnes,Nom\nLaFourchette,A1,05/12/2026,20h30,3,Durand\ngoogle,G-2,2026-12-06,12:00,2,Petit\n",
    );
    expect(r.errors).toEqual([]);
    expect(r.rows[0]).toMatchObject({
      partner: "thefork",
      day: "2026-12-05",
      time: "20:30",
      covers: 3,
      state: "confirmee",
    });
    expect(r.rows[1]!.partner).toBe("google");
  });
  it("tout ou rien : une erreur refuse le fichier", () => {
    const r = parsePartnerBookingsCsv(
      "plateforme;reference;date;heure;couverts;nom\nthefork;A1;2026-12-05;20:00;2;Durand\nzenchef;B;2026-12-05;20:00;2;X\nthefork;A1;2026-12-05;21:00;2;Y\nthefork;C;2026-02-30;20:00;2;Z\n",
    );
    expect(r.rows).toEqual([]);
    expect(r.errors.map((e) => e.line)).toEqual([3, 4, 5]);
    expect(parsePartnerBookingsCsv("plateforme;reference\nthefork;A\n").errors.some((e) => e.column === "date")).toBe(
      true,
    );
  });
});

describe("connecteurs : rien n'est simulé hors transport de test", () => {
  it("API non confirmée en production", () => {
    expect(partnerAdapter("thefork", {})).toBeNull();
    expect(partnerUnavailableReason("opentable", {})).toMatch(/API non confirmée/);
    expect(partnerUnavailableReason("google", { ALTAIR_BOOKING_PARTNERS_TRANSPORT: "mock" })).toBeNull();
  });
  it("réservations fictives stables et marquées DEMO", () => {
    const a = mockBookings("thefork", "2026-12-01");
    expect(a).toEqual(mockBookings("thefork", "2026-12-01"));
    expect(a.every((x) => String(x.externalRef).includes("DEMO"))).toBe(true);
  });
});
