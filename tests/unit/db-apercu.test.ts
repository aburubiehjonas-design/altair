import { describe, expect, it } from "vitest";
import { rowTitle, splitPreview } from "@/app/(app)/plateforme/base-de-donnees/format";

const columns = ["id", "name", "status", "note", "created_at"].map((name) => ({ name }));

/** Fiche d'une table, aperçu des lignes (C14-184, C14-186). */
describe("Aperçu d'une table", () => {
  it("sort les colonnes vides sur toutes les lignes, et les nomme", () => {
    const rows = [
      ["a", "—", "actif", "—", "26/12/2026 10:00"],
      ["b", "Four", "—", "—", "25/12/2026 10:00"],
    ];
    expect(splitPreview(columns, rows)).toEqual({ shown: [0, 1, 2, 4], empty: ["note"] });
  });

  it("titre d'une ligne au téléphone : jamais une valeur masquée ni vide", () => {
    expect(rowTitle(columns, ["a", "Four", "actif", "—", "26/12/2026 10:00"], 0)).toBe("Four · 26/12/2026 10:00 · a");
    expect(rowTitle(columns, ["a", "••••", "actif", "—", "—"], 0)).toBe("actif · a");
    expect(rowTitle(columns, ["—", "[texte]", "—", "—", "—"], 2)).toBe("Ligne 3");
    expect(rowTitle([{ name: "organization_id" }, { name: "status" }], ["Bistrot", "payee"], 0)).toBe(
      "payee · Bistrot",
    );
  });
});
