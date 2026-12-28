/** Feuille de présence du mois : la raison d'une ligne en rouge est écrite (audit 360°, C02-276). */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { MonthRows, type MonthRowData } from "@/app/(app)/rh/presence/month-rows";

const ligne = (r: Partial<MonthRowData>) =>
  renderToStaticMarkup(
    <table>
      <tbody>
        <MonthRows
          rows={[
            {
              id: "e1",
              name: "Zoé FICTIF",
              team: "Cuisine",
              signature: null,
              worked: "0h",
              planned: "0h",
              emarged: 0,
              present: 0,
              missing: null,
              cells: [],
              ...r,
            } as MonthRowData,
          ]}
        />
      </tbody>
    </table>,
  )
    .replace(/<[^>]+>/g, "|")
    .replace(/\|+/g, "|");

it("jamais pointé : le nombre de jours sans pointage, pas « émargé 0/0 j »", () => {
  const t = ligne({ missing: "17 j sans pointage" });
  expect(t).toContain("17 j sans pointage");
  expect(t).not.toContain("émargé");
});

it("pointé en partie : les deux se lisent ; rien à signaler : l'émargement seul", () => {
  const t = ligne({ emarged: 3, present: 14, missing: "1 j sans pointage" });
  expect(t).toContain("émargé 3/14 j");
  expect(t).toContain("1 j sans pointage");
  expect(ligne({ emarged: 15, present: 15 })).not.toContain("sans pointage");
});
