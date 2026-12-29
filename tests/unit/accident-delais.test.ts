import { describe, expect, it } from "vitest";
import { accidentsKeptFrom, declareBy, isPast, stoppedFirst } from "@/lib/admin/accidents";

const by = (utc: string, dep: string | null = "75") => {
  const r = declareBy(new Date(utc), dep);
  return `${r.date} ${r.time}`;
};

describe("délai de 48 heures pour déclarer un accident (C06-159)", () => {
  it("deux jours qui comptent, à la même heure", () => {
    expect(by("2026-12-14T09:30:00Z")).toBe("2026-12-16 10:30");
  });
  it("le dimanche et les jours fériés ne comptent pas", () => {
    expect(by("2026-12-18T09:30:00Z")).toBe("2026-12-21 10:30"); // vendredi, dimanche au milieu
    expect(by("2026-12-24T09:30:00Z")).toBe("2026-12-28 10:30"); // jeudi, Noël et dimanche au milieu
  });
  it("connu un dimanche ou un jour férié : deux jours pleins ensuite", () => {
    expect(by("2026-12-25T09:30:00Z")).toBe("2026-12-28 23:59");
    expect(by("2026-12-20T09:30:00Z")).toBe("2026-12-22 23:59");
  });
  it("Alsace-Moselle : le 26 décembre est férié aussi", () => {
    expect(by("2026-12-24T09:30:00Z", "67")).toBe("2026-12-29 10:30");
  });
  it("tard le soir, le jour est celui de Paris ; le retard se voit à la minute", () => {
    expect(by("2026-07-06T22:30:00Z")).toBe("2026-07-09 00:30");
    const end = declareBy(new Date("2026-12-14T09:30:00Z"), null);
    expect(isPast(end, new Date("2026-12-16T09:30:00Z"))).toBe(false);
    expect(isPast(end, new Date("2026-12-16T09:31:00Z"))).toBe(true);
  });
});

it("chaque année du registre se garde cinq ans après sa fin (C06-161)", () => {
  expect(accidentsKeptFrom("2027-12-31")).toBe("2022-01-01");
  expect(accidentsKeptFrom("2028-01-01")).toBe("2023-01-01");
});

describe("Ordre des accidents (C06-210)", () => {
  it("un accident suivi d'un arrêt passe devant, une ligne annulée non", () => {
    const row = (id: string, stopOn: string | null = null, cancelledAt: Date | null = null) => ({
      id,
      stopOn,
      cancelledAt,
    });
    const rows = [row("9"), row("8", "2026-12-20", new Date()), row("7"), row("6", "2026-12-01"), row("5")];
    expect(stoppedFirst(rows).map((r) => r.id)).toEqual(["6", "9", "8", "7", "5"]);
    // Noté comme déclaré, il n'est plus pressé (C06-460).
    expect(stoppedFirst(rows.map((r) => ({ ...r, declared: r.id === "6" }))).map((r) => r.id)).toEqual(
      rows.map((r) => r.id),
    );
  });
});
