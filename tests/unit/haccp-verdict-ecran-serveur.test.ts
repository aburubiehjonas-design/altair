import { describe, expect, it } from "vitest";
import { tenths } from "@/app/(app)/haccp/receptions/reception-form-commun";
import { tauxTape, temperatureTapee } from "@/lib/haccp/offline-queue";
import { oilConform, isConform, parsePercent, parseTemperature } from "@/lib/haccp/rules";

/** Tour 204 : ce que l'écran annonce pendant la frappe est ce que le serveur enregistre et juge. */
const serveur = (lire: () => string) => {
  try {
    return Number(lire());
  } catch {
    return NaN;
  }
};
const centiemes = (de: number, a: number) =>
  Array.from({ length: a - de + 1 }, (_, i) => {
    const c = de + i;
    const n = Math.abs(c);
    return `${c < 0 ? "-" : ""}${Math.floor(n / 100)},${String(n % 100).padStart(2, "0")}`;
  });

describe("verdict annoncé à l'écran et verdict du serveur", () => {
  it("lit la même température, de −61 à 301 °C au centième", () => {
    const ecarts = centiemes(-6100, 30100).filter(
      (x) => !Object.is(temperatureTapee(x) + 0, serveur(() => parseTemperature(x)) + 0),
    );
    expect(ecarts).toEqual([]);
  });

  it("lit la même température à la livraison", () => {
    const ecarts = centiemes(-3000, 10000).filter((x) => {
      const n = tenths({ neg: x.startsWith("-"), digits: x.replace("-", "") });
      return n === null || n / 10 + 0 !== serveur(() => parseTemperature(x)) + 0;
    });
    expect(ecarts).toEqual([]);
  });

  it("lit le même taux, de 0 à 101 % au centième", () => {
    const ecarts = centiemes(0, 10100).filter(
      (x) =>
        !Object.is(
          tauxTape(x),
          serveur(() => parsePercent(x)),
        ),
    );
    expect(ecarts).toEqual([]);
  });

  it("comprend les mêmes écritures", () => {
    for (const x of ["4 °C", "+4", "- 18", "−18,5", "4.", "٤", "4..5", "3e1", "", "18-", "1 000", "3 ,5"])
      expect(temperatureTapee(x), x).toEqual(serveur(() => parseTemperature(x)));
    for (const x of ["26 %", "26%", "٢٦ %", "+26", "26 ,5", "101"])
      expect(tauxTape(x), x).toEqual(serveur(() => parsePercent(x)));
  });

  it("juge pareil au bord de la limite", () => {
    expect(isConform(parseTemperature("4,04"), "0", "4")).toBe(true);
    expect(temperatureTapee("4,04") > 4).toBe(false);
    expect(temperatureTapee("9,96") < 10).toBe(false);
    expect(temperatureTapee("-17,95") > -18).toBe(false);
    expect(oilConform(null, parsePercent("25,04")).conform).toBe(true);
    expect(tauxTape("25,04") > 25).toBe(false);
  });
});
