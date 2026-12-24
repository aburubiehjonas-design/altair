import { describe, expect, it } from "vitest";
import { lateSalesNotice, missingSales } from "@/lib/home/late-sales";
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
