import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isCalendarDay } from "@/lib/format/date-heure";

describe("dates impossibles", () => {
  it("accepte les jours réels de 1900 à 2199, refuse les années absurdes", () => {
    for (const d of ["1948-02-29", "2026-12-23", "2099-12-31"]) expect(isCalendarDay(d)).toBe(true);
    for (const d of ["0000-01-01", "0026-01-05", "9999-12-31", "2026-02-31", "2026-13-01", "12026-01-05", ""])
      expect(isCalendarDay(d)).toBe(false);
  });

  // Un mois « 9999-12 » faisait tourner sans fin l'export du planning et la feuille de présence : tout le site attendait.
  it("RH et Planning : aucun contrôle de mois n'accepte une année quelconque", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
      );
    const dirs = [
      ...["rh", "planning", "equipe", "pointeuse"].map((d) => `src/app/(app)/${d}`),
      "src/app/mon-planning",
      "src/lib/team",
      "src/lib/services/team",
    ];
    const bad = dirs.flatMap(files).filter((f) => readFileSync(f, "utf8").includes("/^\\d{4}-(0[1-9]|1[0-2])$/"));
    expect(bad).toEqual([]);
  });
});
