import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ComponentProps } from "react";
import { DureeEtiquette } from "@/app/(app)/haccp/etiquettes/fiche-duree";
import type { KitchenLabelKind } from "@/lib/haccp/kitchen-labels";

/** Tour 201 : « Mémoriser », cochée d'office, faisait refuser l'étiquette d'un produit décongelé à 45 jours. */
const rendu = (kind: KitchenLabelKind, n: number, canManage = true) =>
  renderToStaticMarkup(
    <DureeEtiquette
      {...({
        f: { days: String(n), setDays: () => {}, originalDlc: "", dateKind: "dlc", n, preview: null, tropLong: n > 90 },
        choice: { id: "p1", days: null, storageNote: null },
        kind,
        today: "2026-12-29",
        canManage,
      } as unknown as ComponentProps<typeof DureeEtiquette>)}
    />,
  );

describe("étiquette : durée trop longue pour être mémorisée", () => {
  it.each([
    ["decongelation", 30, 31],
    ["ouverture", 60, 61],
  ] as const)("%s : case jusqu'à %i jours, phrase au-delà", (kind, max, trop) => {
    expect(rendu(kind, max)).toContain('name="remember"');
    const html = rendu(kind, trop);
    expect(html).not.toContain('name="remember"');
    expect(html).toContain(`plus de ${max} jours ne se mémorise`);
  });
  it("préparation : la case reste jusqu'à 90 jours ; personne d'autre qu'un responsable ne voit la phrase", () => {
    expect(rendu("production", 90)).toContain('name="remember"');
    expect(rendu("production", 91)).not.toContain("data-non-memorise");
    expect(rendu("decongelation", 45, false)).not.toContain("data-non-memorise");
  });
});
