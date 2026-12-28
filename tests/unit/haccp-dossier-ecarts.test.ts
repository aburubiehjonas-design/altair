import { describe, expect, it } from "vitest";
import { correctiveBlocks } from "@/lib/services/haccp/haccp-dossier-registres";
import type { DossierRows } from "@/lib/services/haccp/haccp-dossier-lecture";

/** C01-326 : le dossier du contrôleur dit ce que l'équipe a fait et qui l'a fait, comme l'écran. Données fictives. */
const gap = {
  title: "Frigo 1 trop chaud",
  source: "manuel",
  detectedAt: new Date("2026-12-10T10:00:00Z"),
  immediateAction: "jetes",
  proposedAction: "4 barquettes au bac" as string | null,
  proposedAt: new Date("2026-12-10T11:00:00Z") as Date | null,
  actionTaken: null as string | null,
  closedAt: null as Date | null,
};
const row = (over: Partial<typeof gap>, closedByName: string | null = null) => {
  const [, table] = correctiveBlocks(
    {
      corrective: [{ action: { ...gap, ...over }, closedByName, createdByName: null, proposedByName: "Léa" }],
      pannes: new Map(),
    } as unknown as DossierRows,
    { from: "2026-12-01", to: "2026-12-31" } as never,
  );
  return (table as unknown as { rows: string[][] }).rows[0]!.slice(3);
};
const closedAt = new Date("2026-12-10T12:00:00Z");

describe("dossier HACCP : actions correctives", () => {
  it("action proposée : écrite, avec son auteur, au lieu de « À TRAITER »", () => {
    const [action, by] = row({});
    expect(action).toContain("À VALIDER : Produits jetés : 4 barquettes au bac");
    expect(by).toBe("Léa");
  });
  it("action validée : le salarié et le responsable", () => {
    expect(row({ actionTaken: "Produits jetés : 4 barquettes au bac", closedAt }, "Marc")[1]).toBe(
      "Léa\nvalidée par Marc",
    );
  });
  it("close autrement : jamais attribuée au salarié", () => {
    expect(row({ actionTaken: "Enregistrement annulé : mauvais frigo", closedAt }, "Marc")[1]).toBe("Marc");
  });
  it("rien de fait : « À TRAITER »", () => {
    expect(row({ proposedAt: null, proposedAction: null })[0]).toBe("À TRAITER");
  });
});
