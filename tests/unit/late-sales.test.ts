import { describe, expect, it } from "vitest";
import {
  emptyOpenDays,
  holesOf,
  lateSalesNotice,
  missingSales,
  salesHoles,
  salesHolesNotice,
  salesRhythm,
  silentRestaurants,
  silentRestaurantsNotice,
} from "@/lib/home/late-sales";
import type { DailyActual } from "@/lib/finance";
import { addDaysIso } from "@/lib/reports/period";

const sale = (id: string, date: string): DailyActual => ({
  establishmentId: id,
  date,
  amountHt: "100",
  covers: null,
  status: "real_unvalidated",
});
/** Une vente par jour jusqu'au 10 décembre, sauf le dimanche. */
const rows = Array.from({ length: 60 }, (_, i) => addDaysIso("2026-12-10", -i))
  .filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() !== 0)
  .map((d) => sale("a", d));
const dec = (to: string) => ({ from: "2026-12-01", to });

describe("ventes qui s'arrêtent avant la fin de la période (C19-124, C19-125)", () => {
  it("compte les jours d'ouverture, sans les dimanches fermés, les jours fériés ni les fermetures notées", () => {
    // Du 11 au 26 : 16 jours, moins deux dimanches et Noël.
    expect(missingSales(rows, ["a", "vide"], dec("2026-12-26"), [])).toEqual([
      { id: "a", until: "2026-12-10", missing: 13 },
    ]);
    const noted = [{ establishmentId: "a", date: "2026-12-11" }];
    expect(missingSales(rows, ["a"], dec("2026-12-13"), noted)).toEqual([{ id: "a", until: "2026-12-10", missing: 1 }]);
    expect(missingSales(rows, ["a"], dec("2026-12-10"), [])).toEqual([]);
  });

  it("des ventes après la période : c'était une fermeture", () => {
    expect(missingSales([...rows, sale("a", "2027-01-04")], ["a"], dec("2026-12-31"), [])).toEqual([]);
  });

  it("phrase à partir de deux jours, avec le nom s'il y a plusieurs restaurants", () => {
    const late = (missing: number) => [{ id: "a", until: "2026-12-10", missing }];
    const one = new Map([["a", "Sud"]]);
    expect(lateSalesNotice(late(1), one)).toBeNull();
    expect(lateSalesNotice(late(3), one)).toBe(
      "Dernière vente reçue le 10/12/2026, 3 jours d'ouverture sans vente depuis.",
    );
    expect(lateSalesNotice(late(3), new Map([...one, ["b", "Nord"]]))).toMatch(/^Sud : dernière vente/);
  });
});

describe("trous au milieu des ventes (C19-127, C19-128)", () => {
  const without = (from: string, to: string) => rows.filter((r) => r.date < from || r.date > to);

  it("une semaine d'import oubliée est un seul trou, dimanche fermé non compté", () => {
    const holed = without("2026-11-25", "2026-12-01");
    expect(salesHoles(holed, ["a"], { from: "2026-11-01", to: "2026-12-10" }, [])).toEqual([
      { id: "a", from: "2026-11-25", to: "2026-12-01", days: 6 },
    ]);
    const noted = ["25", "26", "27", "28"].map((d) => ({ establishmentId: "a", date: `2026-11-${d}` }));
    expect(salesHoles(holed, ["a"], { from: "2026-11-01", to: "2026-12-10" }, noted)).toEqual([]);
  });

  it("rythme calculé une fois : mêmes trous, mois par mois, que l'année relue à chaque fois (tour 110)", () => {
    const holed = [...without("2026-11-10", "2026-11-14"), sale("b", "2026-11-12")];
    const rhythm = salesRhythm(holed.filter((r) => r.establishmentId === "a").map((r) => r.date));
    for (const period of [
      { from: "2026-10-01", to: "2026-10-31" },
      { from: "2026-11-01", to: "2026-11-30" },
      dec("2026-12-31"),
    ])
      expect(holesOf("a", rhythm, period, [])).toEqual(salesHoles(holed, ["a"], period, []));
    expect(holesOf("a", rhythm, { from: "2026-11-01", to: "2026-11-30" }, [])).toHaveLength(1);
    expect(holesOf("a", salesRhythm([]), dec("2026-12-31"), [])).toEqual([]);
  });

  it("deux trous séparés par une vente restent deux trous trop courts ; les ventes en retard ne sont pas un trou", () => {
    const holed = rows.filter((r) => !["2026-12-01", "2026-12-02", "2026-12-04", "2026-12-05"].includes(r.date));
    expect(salesHoles(holed, ["a"], dec("2026-12-10"), [])).toEqual([]);
    expect(salesHoles(rows, ["a", "vide"], dec("2026-12-24"), [])).toEqual([]);
  });

  it("restaurant tout neuf, fermé dimanche et lundi : aucun faux trou", () => {
    const young = rows.filter((r) => r.date >= "2026-11-24" && new Date(`${r.date}T00:00:00Z`).getUTCDay() !== 1);
    expect(
      emptyOpenDays(
        young.map((r) => r.date),
        { from: "2026-11-24", to: "2026-12-10" },
        new Set(),
      ),
    ).toEqual([]);
    expect(emptyOpenDays([], { from: "2026-11-24", to: "2026-12-10" }, new Set())).toEqual([]);
  });

  it("phrase : trois trous au plus, les autres sont comptés", () => {
    const hole = (days: number) => ({ id: "a", from: "2026-11-02", to: "2026-11-07", days });
    const one = new Map([["a", "Sud"]]);
    expect(salesHolesNotice([], one)).toBeNull();
    expect(salesHolesNotice([hole(6)], one)).toBe("du 02/11/2026 au 07/11/2026, 6 jours d'ouverture.");
    expect(salesHolesNotice([3, 4, 5, 6, 7].map(hole), one)).toMatch(/Et 2 autres périodes\.$/);
  });
});

describe("restaurant du groupe sans aucune vente (C07-231)", () => {
  const none = new Set<string>();
  it("nommé seulement quand un autre restaurant a des ventes", () => {
    expect(silentRestaurants(rows, ["a", "neuf"], none)).toEqual(["neuf"]);
    expect(silentRestaurants(rows, ["a"], none)).toEqual([]);
    expect(silentRestaurants([], ["a", "neuf"], none)).toEqual([]);
  });

  it("le chiffre d'affaires du comptable compte comme des ventes", () => {
    expect(silentRestaurants(rows, ["a", "neuf"], new Set(["neuf"]))).toEqual([]);
    expect(silentRestaurants([], ["a", "neuf"], new Set(["a"]))).toEqual(["neuf"]);
  });

  it("phrase au singulier et au pluriel", () => {
    const names = new Map([
      ["b", "Nord"],
      ["c", "Est"],
    ]);
    expect(silentRestaurantsNotice([], names)).toBeNull();
    expect(silentRestaurantsNotice(["b"], names)).toBe(
      "Nord : aucune vente reçue. Ses charges connues comptent dans le total, sans ventes en face.",
    );
    expect(silentRestaurantsNotice(["b", "c"], names)).toMatch(/^Nord, Est : .* Leurs charges/);
    const many = new Map(["a", "b", "c", "d", "e"].map((id) => [id, id.toUpperCase()]));
    expect(silentRestaurantsNotice([...many.keys()].slice(1), many)).toMatch(/^B, C, D et 1 autre :/);
    expect(silentRestaurantsNotice([...many.keys()], many)).toMatch(/^A, B, C et 2 autres :/);
  });
});
