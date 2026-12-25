import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { describeAction, entityLabel } from "@/lib/compliance/journal-labels";

/** Audit 360°, chantier 11, lot 13 : le journal affichait « bank_import » ou « Avis client : autre action ». */
function codesEcrits(dir: string, champ: RegExp, code: RegExp, out = new Set<string>()): Set<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) codesEcrits(p, champ, code, out);
    else if (/\.tsx?$/.test(e.name))
      for (const m of readFileSync(p, "utf8").matchAll(champ)) for (const c of m[0].matchAll(code)) out.add(c[1]!);
  }
  return out;
}
const SRC = join(process.cwd(), "src");

describe("journal des actions : tout est en français", () => {
  it("chaque type d'objet écrit dans le code a un libellé", () => {
    const objets = [...codesEcrits(SRC, /entityType: "[a-z_]+"/g, /"([a-z_]+)"/g), "data_export"];
    expect(objets.length).toBeGreaterThan(100);
    expect(objets.filter((o) => entityLabel(o) === o)).toEqual([]);
  });

  it("chaque action écrite dans le code a un libellé, jamais « autre action »", () => {
    // Toute la ligne, pour voir aussi les deux branches de `x ? "a.enable" : "a.disable"`.
    const actions = [...codesEcrits(SRC, /\b(?:action:|\w*ACTION =) .*/g, /"([a-z_]+(?:\.[a-z_]+)+)"/g)];
    expect(actions.length).toBeGreaterThan(700);
    expect(actions.filter((a) => !describeAction(a).known)).toEqual([]);
  });

  it("un entretien du salarié n'est jamais présenté comme un avis client", () => {
    for (const a of ["plan", "cancel", "share", "sheet.save", "sign"])
      expect(describeAction(`review.${a}`).label).toMatch(/^Entretien du salarié : /);
  });

  it("un code inconnu reste visible (rien n'est masqué)", () => {
    expect(entityLabel("objet_inconnu")).toBe("objet_inconnu");
    expect(describeAction("review.inconnu").known).toBe(false);
  });
});
