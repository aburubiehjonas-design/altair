import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fmtDays, fmtRestHours, isNegative } from "@/lib/team/leave";
import { Stat } from "@/app/(app)/equipe/[id]/tab-conges";

// Erreur 2482472772 (v0.216, onglet « Congés » de la fiche salarié) : la couleur rouge était calculée sur le
// libellé affiché (« 16 j », « 0 h »), que Decimal refuse ; tout l'onglet tombait sur « Une erreur est survenue ».
describe("fiche salarié, onglet Congés", () => {
  it("affiche les compteurs formatés sans planter", () => {
    for (const v of [fmtDays("16"), fmtDays("0"), fmtDays("-0.06"), fmtRestHours(0), fmtRestHours(-125)]) {
      const html = renderToStaticMarkup(createElement(Stat, { label: "Solde", v }));
      expect(html).toContain(v);
      expect(html).not.toContain("text-danger");
    }
  });
  it("met en rouge un solde négatif à partir de la valeur brute", () => {
    expect(
      renderToStaticMarkup(createElement(Stat, { label: "Solde", v: fmtDays("-1.5"), negative: isNegative("-1.5") })),
    ).toContain("text-danger");
    expect(
      renderToStaticMarkup(createElement(Stat, { label: "Solde", v: fmtRestHours(-30), negative: -30 < 0 })),
    ).toContain("text-danger");
  });
  it("isNegative attend la valeur brute, pas le libellé", () => {
    expect(() => isNegative("16 j")).toThrow();
    expect(isNegative("-0.5")).toBe(true);
    expect(isNegative("0")).toBe(false);
  });
});
