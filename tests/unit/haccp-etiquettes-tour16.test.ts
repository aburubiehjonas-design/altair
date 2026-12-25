import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fmtLabelTime } from "@/lib/format/date-heure";
import { compositionText, shelfText } from "@/lib/haccp/kitchen-labels";
import { ALLERGENS } from "@/lib/recipes/allergens";

const one = (name: string, allergens: string[]) => compositionText([{ name, allergens }]);

describe("étiquettes cuisine (tour 16)", () => {
  it("un allergène est toujours écrit, même si un autre mot lui ressemble (C01-149)", () => {
    expect(one("Sauce laitue", ["lait"])).toBe("Sauce laitue (lait)");
    expect(one("Salade de fruits", ["fruits_coque"])).toBe("Salade de fruits (fruits à coque)");
    expect(one("Lait entier", ["lait"])).toBe("Lait entier");
    expect(one("Œuf dur", ["oeufs"])).toBe("Œuf dur");
    expect(one("Oeufs plein air", ["oeufs"])).toBe("Oeufs plein air");
  });
  it("un nom qui dit le contraire ne cite pas l'allergène (C01-175)", () => {
    for (const n of ["Curry au lait de coco", "Lait d'amande", "Lait d’avoine", "Lait végétal", "Biscuit sans lait"])
      expect(one(n, ["lait"])).toBe(`${n} (lait)`);
    expect(one("Pain sans gluten", ["gluten"])).toBe("Pain sans gluten (gluten)");
    for (const n of ["Pain 0 % gluten", "Pain 0% de gluten", "Pain sans aucun gluten", "Pain sans blé ni gluten"])
      expect(one(n, ["gluten"])).toBe(`${n} (gluten)`); // C01-194
    expect(one("Pain 10 % gluten", ["gluten"])).toBe("Pain 10 % gluten");
    expect(one("Cake sans gluten ni lait", ["gluten", "lait"])).toBe("Cake sans gluten ni lait (gluten, lait)");
    expect(one("Sauce sans traces de soja", ["soja"])).toBe("Sauce sans traces de soja (soja)");
    // Il est bien là : rien à ajouter.
    for (const n of ["Pain sans gluten au lait", "Lait de brebis", "Lait de coco et lait entier", "Confiture de lait"])
      expect(one(n, ["lait"])).toBe(n);
    expect(one("Lait de soja", ["soja"])).toBe("Lait de soja");
  });
  it("le libellé de chacun des 14 allergènes le cite", () => {
    for (const a of ALLERGENS) expect(one(a.label, [a.code])).toBe(a.label);
  });
  it("une étiquette saisie après coup n'affiche pas d'heure inventée (C01-147)", () => {
    expect(fmtLabelTime(new Date("2026-12-20T12:00:00Z"))).toBe("20/12/2026");
    expect(fmtLabelTime(new Date("2026-12-20T12:00:01.250Z"))).toBe("20/12/2026 13:00");
  });
  it("date d'origine plus courte : la durée affichée ne contredit plus la date (C01-176)", () => {
    const l = { producedAt: new Date("2026-12-24T10:00:00Z"), shelfLifeDays: 5 };
    expect(shelfText({ ...l, dlc: "2026-12-26", originalDlc: "2026-12-26" })).toBe("date d'origine");
    expect(shelfText({ ...l, dlc: "2026-12-29", originalDlc: "2026-12-29" })).toBe("J+5");
    expect(shelfText({ ...l, dlc: "2026-12-29", originalDlc: null })).toBe("J+5");
  });
  it("base vide ou nom introuvable : l'étiquette au nom tapé reste possible (C01-153)", () => {
    const f = readFileSync("src/app/(app)/haccp/etiquettes/label-form.tsx", "utf8");
    expect(f.match(/\{freeButton\(/g)).toHaveLength(2);
  });
});
