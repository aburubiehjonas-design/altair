import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { afterReading } from "@/lib/haccp/lecture-etiquette";

vi.mock("@/app/(app)/equipe/address-field", () => ({ AddressField: () => null }));
vi.mock("@/app/(app)/equipe/contract-fields", () => ({ ContractFields: () => null }));
vi.mock("@/app/(app)/equipe/work-permits-field", () => ({ WorkPermitsField: () => null }));
const { SensitiveSection } = await import("@/app/(app)/equipe/employee-sections");

/** Audit 360°, C12-255 : le lot lu sur une photo retirée ne reste pas pour le produit suivant. */
describe("lot et DLC lus sur la photo d'une étiquette", () => {
  it("remplit un champ vide", () => {
    expect(afterReading("", "", "LOT-A")).toEqual({ value: "LOT-A", filled: "LOT-A" });
  });
  it("suit la nouvelle photo quand le champ venait de la précédente", () => {
    expect(afterReading("LOT-A", "LOT-A", "LOT-B")).toEqual({ value: "LOT-B", filled: "LOT-B" });
    expect(afterReading("LOT-A", "LOT-A", null)).toEqual({ value: "", filled: "" });
  });
  it("garde ce que l'équipe a tapé ou corrigé", () => {
    expect(afterReading("L 42", "", "LOT-A").value).toBe("L 42");
    expect(afterReading("LOT-A1", "LOT-A", "LOT-B").value).toBe("LOT-A1");
  });
});

/** C12-258 : un seul des deux saisi, la fiche annonçait « NIR et IBAN : renseignés ». */
describe("fiche salarié sans droit sur les données sensibles", () => {
  it("dit séparément si le NIR et l'IBAN sont renseignés", () => {
    const html = renderToStaticMarkup(
      <SensitiveSection errors={{}} canSensitive={false} masked={{ socialSecurity: "1 ** 45", iban: null }} />,
    );
    expect(html).toContain("NIR renseigné, IBAN non renseigné.");
    expect(html).not.toContain("1 ** 45");
  });
});
