import { publicBookingSchema, publicGroupSchema } from "@/lib/services/reservations/online-booking";
import { describe, expect, it } from "vitest";
import {
  canTransition,
  formatPhone,
  mondayOf,
  normalizePhone,
  parisInstant,
  serviceSlots,
  slotOf,
  suggestTables,
  tableFit,
  timeInService,
  onlineDeadEnd,
  phoneProblem,
  serviceHoursProblem,
  servicesOverlap,
} from "@/lib/reservations/rules";

describe("réservations : règles", () => {
  it("créneaux d'un service, y compris après minuit", () => {
    expect(serviceSlots({ firstTime: "19:00", lastTime: "21:00", slotMinutes: 30 })).toEqual([
      "19:00",
      "19:30",
      "20:00",
      "20:30",
      "21:00",
    ]);
    expect(serviceSlots({ firstTime: "23:00", lastTime: "00:30", slotMinutes: 30 })).toEqual([
      "23:00",
      "23:30",
      "00:00",
      "00:30",
    ]);
    expect(slotOf("20:14", { firstTime: "19:00", slotMinutes: 30 })).toBe("20:00");
    expect(slotOf("00:10", { firstTime: "23:00", slotMinutes: 30 })).toBe("00:00");
    expect(timeInService("00:15", { firstTime: "23:00", lastTime: "00:30" })).toBe(true);
    expect(timeInService("18:59", { firstTime: "19:00", lastTime: "22:00" })).toBe(false);
  });
  it("heure de Paris → UTC, été comme hiver", () => {
    expect(parisInstant("2026-12-05", "20:00").toISOString()).toBe("2026-12-05T19:00:00.000Z");
    expect(parisInstant("2026-07-14", "20:00").toISOString()).toBe("2026-07-14T18:00:00.000Z");
    expect(parisInstant("2026-12-31", "00:30", true).toISOString()).toBe("2026-12-31T23:30:00.000Z");
    // Jour du passage à l'heure d'été (29 mars 2026) : 12 h = 10 h UTC.
    expect(parisInstant("2026-03-29", "12:00").toISOString()).toBe("2026-03-29T10:00:00.000Z");
  });
  it("téléphones", () => {
    expect(normalizePhone("06 12 34 56 78")).toBe("+33612345678");
    expect(normalizePhone("0033 6 12 34 56 78")).toBe("+33612345678");
    expect(normalizePhone("+44 20 7946 0000")).toBe("+442079460000");
    expect(normalizePhone("12")).toBeNull();
    expect(formatPhone("+33612345678")).toBe("06 12 34 56 78");
  });
  it("statuts : passages autorisés", () => {
    expect(canTransition("confirmee", "arrivee")).toBe(true);
    expect(canTransition("terminee", "annulee")).toBe(false);
    expect(canTransition("annulee", "confirmee")).toBe(true);
  });
  it("tables proposées : la plus petite qui suffit d'abord", () => {
    expect(
      suggestTables(
        [
          { id: "a", seats: 6 },
          { id: "b", seats: 2 },
          { id: "c", seats: 4 },
        ],
        3,
      ).map((x) => x.id),
    ).toEqual(["c", "a"]);
  });
  it("lundi de la semaine", () => {
    expect(mondayOf("2026-12-06")).toBe("2026-11-30");
    expect(mondayOf("2026-11-30")).toBe("2026-11-30");
  });
});

describe("tables du plan pour un créneau", () => {
  const d = (h: string) => new Date(`2026-12-05T${h}:00Z`);
  const tables = [
    { id: "a", seats: 2 },
    { id: "b", seats: 4 },
    { id: "c", seats: 6 },
  ];
  const busy = [{ tableId: "c", startsAt: d("19:00"), endsAt: d("21:00") }];
  it("une table suffit, tables à rapprocher, ou aucune", () => {
    expect(tableFit(tables, busy, d("19:30"), d("21:30"), 4)).toBe("table");
    expect(tableFit(tables, busy, d("19:30"), d("21:30"), 6)).toBe("assembler");
    expect(tableFit(tables, busy, d("21:00"), d("23:00"), 6)).toBe("table"); // la table c se libère à 21 h
    expect(tableFit(tables, busy, d("19:30"), d("21:30"), 7)).toBe("aucune");
    expect(tableFit([], busy, d("19:30"), d("21:30"), 2)).toBeNull();
  });
});

describe("numéro que le restaurant pourra rappeler (tour 154)", () => {
  it("accepte les écritures habituelles, en France et ailleurs", () => {
    for (const p of [
      "06 12 34 56 78",
      "06.12.34.56.78",
      "+33 6 12 34 56 78",
      "+33 (0)6 12 34 56 78",
      "0033612345678",
      "33612345678",
      "+44 7700 900123",
      "+32 470 12 34 56",
      "+1 (212) 555-0100",
      "+852 5123 4567",
    ])
      expect(phoneProblem(p), p).toBeNull();
  });
  it("page de réservation et demande de groupe : le client l'apprend avant d'envoyer", () => {
    const tel = (s: typeof publicBookingSchema | typeof publicGroupSchema, phone: string) =>
      s
        .safeParse({ phone })
        .error?.issues.filter((i) => i.path[0] === "phone")
        .map((i) => i.message);
    for (const s of [publicBookingSchema, publicGroupSchema]) {
      expect(tel(s, "06 12 34 56 7")).toEqual([expect.stringMatching(/à vérifier/)]);
      expect(tel(s, "06 12 34 56 78")).toEqual([]);
    }
  });
  it("refuse un chiffre oublié ou en trop, un zéro oublié et deux numéros à la fois", () => {
    for (const p of ["06 12 34 56 7", "06 12 34 56 789", "6 12 34 56 78", "+33 6 12 34 56 7", "12", "abc"])
      expect(phoneProblem(p), p).toMatch(/mal écrit|incomplet|à vérifier/);
    expect(phoneProblem("0612345678/0142000000")).toMatch(/un seul numéro/);
    expect(phoneProblem("+33612345678 +33142000000")).toMatch(/un seul numéro/);
  });
});

describe("horaires d'un service (tour 160)", () => {
  const h = (firstTime: string, lastTime: string, weekdays = [1, 2]) => ({ firstTime, lastTime, weekdays });
  it("après minuit accepté, heures inversées ou mal tapées refusées", () => {
    for (const [a, b] of [
      ["12:00", "14:00"],
      ["19:00", "00:30"],
      ["22:00", "05:00"],
      ["12:00", "12:00"],
    ] as const)
      expect(serviceHoursProblem(h(a, b)), a).toBeNull();
    expect(serviceHoursProblem(h("19:30", "10:30"))).toBe(
      "La dernière arrivée (10 h 30) est avant la première (19 h 30) : vérifiez les deux heures.",
    );
    expect(serviceHoursProblem(h("14:00", "12:00"))).toMatch(/vérifiez/);
  });
  it("services aux mêmes heures le même jour", () => {
    expect(servicesOverlap(h("12:00", "14:00"), h("19:00", "22:00"))).toBe(false);
    expect(servicesOverlap(h("12:00", "14:30"), h("14:00", "22:00"))).toBe(true);
    expect(servicesOverlap(h("12:00", "14:30"), h("12:00", "14:30", [6, 7]))).toBe(false);
    expect(servicesOverlap(h("19:00", "01:00"), h("23:00", "02:00"))).toBe(true);
  });
});

describe("page de réservation ouverte qui ne propose rien (tour 164)", () => {
  const sv = (slotCapacity: number | null, serviceCapacity: number | null, active = true) => ({
    slotCapacity,
    serviceCapacity,
    active,
  });
  it("aucun service ouvert, ou tables trop grandes pour tous les créneaux", () => {
    expect(onlineDeadEnd([sv(null, 40, false)], 8)).toEqual({ kind: "aucun_service" });
    expect(onlineDeadEnd([sv(4, 40), sv(6, 30)], 8)).toEqual({ kind: "trop_grand", max: 6 });
    expect(onlineDeadEnd([sv(4, 40), sv(10, 30)], 8)).toBeNull();
    expect(onlineDeadEnd([sv(null, 40)], 8)).toBeNull();
    expect(onlineDeadEnd([sv(null, null)], 50)).toBeNull();
  });
});
