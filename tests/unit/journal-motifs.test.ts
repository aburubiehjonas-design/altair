import { describe, expect, it } from "vitest";
import { reasonLabel } from "@/lib/compliance/journal-labels";

// Tour 37 du site vitrine : la colonne « Motif » du journal montrait « unvalidated » à un restaurateur.
describe("motifs du journal", () => {
  it("traduit les codes écrits par les traitements automatiques", () => {
    expect(reasonLabel("unvalidated")).toBe("Pas validé à temps");
    expect(reasonLabel("late")).toBe("Créneau dépassé");
  });
  it("garde tel quel un motif saisi par une personne, et l'absence de motif", () => {
    expect(reasonLabel("contrat terminé")).toBe("contrat terminé");
    expect(reasonLabel("constructor")).toBe("constructor");
    expect(reasonLabel(null)).toBeNull();
  });
});
