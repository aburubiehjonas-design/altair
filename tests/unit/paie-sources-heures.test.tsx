/** C12-143 : colonne « Sources » de la préparation de la paie, un point seulement entre deux mentions. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { MoisPaie } from "@/app/(app)/pointeuse/paie/paie-commun";
import { SourcesHeures } from "@/app/(app)/pointeuse/paie/sources-heures";

const texte = (validated: number, noShows: number, halfAbsentDays: string[] = []) =>
  renderToStaticMarkup(
    <SourcesHeures
      r={
        {
          days: { validated, clock: 0, planned: 0 },
          noShows,
          halfAbsentDays,
          mixedWeeks: [],
        } as unknown as MoisPaie["rows"][number]
      }
    />,
  ).replace(/<[^>]+>/g, "");

it("un salarié absent tout le mois : la mention ne commence pas par un point", () => {
  expect(texte(0, 1)).toBe("1 absence injustifiée");
  expect(texte(3, 2)).toBe("3 validés · 2 absences injustifiées");
  expect(texte(0, 0)).toBe("");
});

it("l'absence injustifiée reste avec les sources, avant ce qui est à vérifier", () => {
  expect(texte(1, 1, ["2026-11-04"])).toBe(
    "1 validé · 1 absence injustifiéeAbsent une partie du service, à vérifier : 04/11/2026",
  );
});
