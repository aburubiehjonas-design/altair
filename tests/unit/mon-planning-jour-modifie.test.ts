import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Jour } from "@/app/mon-planning/semaine";

const w = { shifts: [], absences: [], notes: {}, holidays: {} } as unknown as Parameters<typeof Jour>[0]["w"];
const day = (changed: string[]) =>
  renderToStaticMarkup(
    createElement(Jour, { w, d: "2026-12-30", i: 2, today: "2026-12-28", changed: new Set(changed) }),
  );

describe("semaine du salarié : un jour modifié (tour 139)", () => {
  it("la colonne du jour s'élargit pour « Modifié », au lieu de recouvrir le poste", () => {
    expect(day(["2026-12-30"])).toContain("Modifié");
    expect(day(["2026-12-30"])).toContain("w-16");
    // Toute la semaine garde le même alignement, jours inchangés compris.
    expect(day(["2026-12-31"])).toContain("w-16");
    expect(day(["2026-12-31"])).not.toContain("Modifié");
    expect(day([])).toContain("w-10");
  });
  it("un jour vidé s'affiche en hauteur : l'étiquette ne tient pas à côté de la date", () => {
    expect(day(["2026-12-30"])).not.toContain("items-baseline");
    expect(day([])).toContain("items-baseline");
  });
});
