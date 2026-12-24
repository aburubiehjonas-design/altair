import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deMois } from "@/lib/home/dates";

/** Audit 360°, chantier 11, lot 13 : « Rapport de octobre », « mois de avril 2027 » dans une attestation. */
function fichiers(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? fichiers(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );
}

describe("nom d'un mois après « de »", () => {
  it("élision devant une voyelle", () => {
    expect(["avril 2027", "août", "octobre", "mai"].map(deMois)).toEqual([
      "d'avril 2027",
      "d'août",
      "d'octobre",
      "de mai",
    ]);
  });

  it("aucune page ne colle « de » à un nom de mois sans passer par deMois", () => {
    const fautes = fichiers(join(process.cwd(), "src")).filter((f) =>
      /\bde \$?\{(?:monthLabel|monthTitle|monthName|MONTHS)\b/.test(readFileSync(f, "utf8")),
    );
    expect(fautes).toEqual([]);
  });
});
