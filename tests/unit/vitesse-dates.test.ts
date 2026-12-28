import { describe, expect, it, vi } from "vitest";
import { groupBy, memoize } from "@/lib/cache/memo";
import { addDays as financeAddDays } from "@/lib/finance/recurrence";
import { daysInPeriod } from "@/lib/finance/period";
import { addDays, mondayOf } from "@/lib/team/planning";
import { monthLabel } from "@/lib/services/finance/period-guard";
import { parisDate, parisHHMM, serviceDay } from "@/lib/team/clock";

/** Audit vitesse du 23/12/2026 : les calculs gardés en mémoire rendent exactement les mêmes résultats que le calcul direct. */
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

describe("memoize", () => {
  it("ne calcule qu'une fois, reste borné et ne garde jamais une erreur", () => {
    let calls = 0;
    const f = memoize((n: number) => {
      calls++;
      if (n < 0) throw new Error("refusé");
      return n * 2;
    }, 3);
    expect([f(1), f(1), f(1)]).toEqual([2, 2, 2]);
    expect(calls).toBe(1);
    expect(() => f(-1)).toThrow("refusé");
    expect(() => f(-1)).toThrow("refusé");
    expect(calls).toBe(3);
    for (const n of [2, 3, 4, 5, 1]) expect(f(n)).toBe(n * 2);
  });
  it("garde aussi un résultat nul ou vide", () => {
    let calls = 0;
    const f = memoize((_: string) => (calls++, 0));
    f("a");
    f("a");
    expect(calls).toBe(1);
  });
});

describe("groupBy", () => {
  it("range les lignes par clé dans leur ordre d'origine", () => {
    const g = groupBy([3, 1, 4, 1, 5, 9, 2, 6], (n) => (n % 2 ? "impair" : "pair"));
    expect(g.get("impair")).toEqual([3, 1, 1, 5, 9]);
    expect(g.get("pair")).toEqual([4, 2, 6]);
    expect(g.get("autre")).toBeUndefined();
  });
});

describe("dates de l'équipe et de la finance", () => {
  it("quatre ans de jours, deux passages : mêmes lendemains et mêmes lundis que le calcul direct", () => {
    const start = Date.UTC(2023, 11, 1);
    for (let pass = 0; pass < 2; pass++)
      for (let i = 0; i < 1461; i++) {
        const t = start + i * 86_400_000,
          iso = day(t);
        for (const n of [-7, -1, 0, 1, 31]) {
          expect(addDays(iso, n)).toBe(day(t + n * 86_400_000));
          expect(financeAddDays(iso, n)).toBe(day(t + n * 86_400_000));
        }
        expect(mondayOf(iso)).toBe(day(t - ((new Date(t).getUTCDay() + 6) % 7) * 86_400_000));
        expect(daysInPeriod({ from: day(start), to: iso })).toBe(i + 1);
      }
  });
  it("une date impossible est refusée à chaque appel", () => {
    for (let i = 0; i < 2; i++) {
      expect(() => addDays("pas-une-date", 1)).toThrow("Date incomplète : choisissez le jour, le mois et l'année.");
      expect(() => mondayOf("pas-une-date")).toThrow("Date incomplète : choisissez le jour, le mois et l'année.");
      expect(() => financeAddDays("2026-02-30", 1)).toThrow("Date inexistante");
      expect(() => daysInPeriod({ from: "2026-02-30", to: "2026-03-01" })).toThrow("Date inexistante");
    }
  });
});

describe("heure de Paris", () => {
  const direct = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const check = (d: Date) => {
    const p = Object.fromEntries(direct.formatToParts(d).map((x) => [x.type, x.value]));
    expect(parisHHMM(d)).toBe(`${p.hour}:${p.minute}`);
    expect(parisDate(d)).toBe(`${p.year}-${p.month}-${p.day}`);
    const service = new Date(
      Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) - (Number(p.hour) < 5 ? 1 : 0)),
    );
    expect(serviceDay(d)).toBe(day(service.getTime()));
  };
  it("chaque minute des nuits de changement d'heure", () => {
    for (const from of [Date.UTC(2026, 2, 28, 22), Date.UTC(2026, 9, 24, 22)])
      for (let m = 0; m < 360; m++) check(new Date(from + m * 60_000 + 59_999));
  });
  it("instants répartis sur un siècle, secondes comprises", () => {
    for (let i = 0; i < 3000; i++) check(new Date(Date.UTC(1905, 0, 1) + i * 1_373_333_777));
  });
  it("une date invalide est toujours refusée", () => {
    expect(() => parisHHMM(new Date(Number.NaN))).toThrow();
  });
});

describe("libellé de mois des clôtures (C10-131)", () => {
  it("reste le même, avec un seul format créé pour toute la liste", () => {
    const creer = vi.spyOn(Intl, "DateTimeFormat");
    const mois = Array.from(
      { length: 48 },
      (_, i) => `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`,
    );
    const lus = mois.map(monthLabel);
    expect(creer.mock.calls.length).toBeLessThanOrEqual(1);
    creer.mockRestore();
    expect(lus).toEqual(
      mois.map((m) => {
        const s = new Date(`${m}-01T00:00:00Z`).toLocaleDateString("fr-FR", {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        });
        return s.charAt(0).toUpperCase() + s.slice(1);
      }),
    );
  });
});
