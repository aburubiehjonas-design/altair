import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { changedFields } from "@/lib/compliance/journal-labels";

const lire = (f: string) => readFileSync(f, "utf8");

describe("journal : réglage fin des accès (C07-148)", () => {
  const base = { added: [], removed: [] };

  it("nomme les droits retirés et ajoutés, jamais leur code", () => {
    expect(changedFields(base, { added: ["bank.view"], removed: ["stock.manage"] }).names).toEqual([
      "droit ajouté (Voir la banque et la trésorerie)",
      "droit retiré (Inventaires et mouvements de stock)",
    ]);
  });

  it("un droit ajouté puis repris est dit retiré, et l'inverse", () => {
    expect(changedFields({ added: ["bank.view"], removed: [] }, base).names[0]).toMatch(/^droit retiré/);
    expect(changedFields({ added: [], removed: ["stock.manage"] }, base).names[0]).toMatch(/^droit ajouté/);
  });

  it("au-delà de trois droits, compte les autres", () => {
    const removed = ["stock.view", "stock.manage", "recipes.view", "recipes.manage", "sales.view"];
    expect(changedFields(base, { added: [], removed }).names).toEqual([
      expect.stringMatching(/^droits retirés \(.+ ; .+ ; .+ et 2 autres\)$/),
    ]);
  });

  it("ne déduit rien quand le rôle change aussi, ni pour un autre événement", () => {
    expect(
      changedFields({ role: "chef", ...base }, { role: "rh", added: [], removed: ["stock.view"] }).names,
    ).not.toContainEqual(expect.stringMatching(/^droit/));
    expect(changedFields({ added: 1 }, { added: 2 }).names).toHaveLength(1);
  });
});

describe("suppression impossible (C07-144)", () => {
  for (const quoi of ["etablissements", "societes"])
    it(`${quoi} : la raison passe avant l'archive, sans numéro d'étape`, () => {
      const t = lire(`src/app/(app)/administration/${quoi}/[id]/supprimer/page.tsx`);
      const [avant, raison, apres] = ["{!blocked && archive}", "Avant de supprimer", "{blocked && archive}"].map((x) =>
        t.indexOf(x),
      );
      expect(avant).toBeGreaterThan(0);
      expect(raison).toBeGreaterThan(avant!);
      expect(apres).toBeGreaterThan(raison!);
    });
});
