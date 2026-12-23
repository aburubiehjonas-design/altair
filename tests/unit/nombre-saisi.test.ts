import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { euroCents, typedNumber, type TypedUnits } from "@/lib/format/nombre-saisi";
import { parsePriceCell } from "@/lib/imports/price-list";
import { parseAmount } from "@/lib/bank/statement";
import { parseTemperature } from "@/lib/haccp/rules";
import { contractSchema } from "@/lib/services/team/team";

const cases: [string, TypedUnits, string][] = [
  ["12,50", "€", "12.50"],
  [" 1 234,50 € ", "€", "1234.50"],
  ["1\u202f234\u00a0567,5", "€", "1234567.5"],
  ["12€50", "€", "12.50"],
  ["12 € 50", "€", "12.50"],
  ["1 250€5", "€", "1250.50"],
  ["€ 12", "€", "12"],
  ["12 euros", "€", "12"],
  ["12,5 EUR", "€", "12.5"],
  ["1.234,50", "€", "1234.50"],
  ["1,234.50", "€", "1234.50"],
  ["−5", "€", "-5"],
  ["25 %", "%", "25"],
  ["60 €/h", "€/h", "60"],
  ["600 h", "€%/h", "600"],
  ["35h", "h", "35"],
  ["7h30", "h", "7.50"],
  ["7h20", "h", "7.33"],
  ["151h67", "h", "151.67"],
  ["35:30", "h", "35.50"],
  ["", "€", ""],
];
describe("nombres tapés ou collés", () => {
  it.each(cases)("« %s » (%s) → %s", (raw, units, want) => expect(typedNumber(raw, units)).toBe(want));

  it("une écriture douteuse n'est jamais transformée en un autre nombre", () => {
    const ok = /^-?\d+(\.\d+)?$/;
    for (const v of ["12 50", "1 23 4", "12€505", "5 %", "12;50", "1 234 5"]) expect(typedNumber(v)).not.toMatch(ok);
    expect(typedNumber("12€50", "")).not.toMatch(ok);
    expect(typedNumber("7h30")).not.toMatch(ok);
  });

  it("un nombre déjà propre ne change pas", () => {
    for (const v of ["0", "12.5", "1234.5000", "-3.25", "1000000"]) expect(typedNumber(v)).toBe(v);
  });

  it("les fichiers importés lisent aussi « 12€50 »", () => {
    expect(euroCents("12€50")).toBe("12,50");
    expect(parsePriceCell("12€50")).toBe("12.5");
    expect(parsePriceCell("1 234,50 € HT")).toBe("1234.5");
    expect(parseAmount("12€50")).toBe(parseAmount("12,50"));
  });

  it("une température « 3 5 » est refusée au lieu de devenir 35 °C", () => {
    expect(() => parseTemperature("3 5")).toThrow();
    expect(parseTemperature("- 18,5 °C")).toBe("-18.5");
  });

  it("« 35h30 » par semaine sur une fiche salarié vaut 35,5 heures, pas 3 530", () => {
    expect(contractSchema.in.shape.weeklyHours.parse("35h30")).toBe("35.50");
  });

  it("aucun service n'enlève lui-même les espaces d'un nombre saisi", () => {
    const bad: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (
          /\.tsx?$/.test(e.name) &&
          /replace\([^)]*\\s[^)]*\/g, ""\)\s*\.replace\(",", "\."\)/.test(readFileSync(p, "utf8"))
        )
          bad.push(p);
      }
    };
    walk("src/lib/services");
    walk("src/app");
    expect(bad).toEqual([]);
  });
});
