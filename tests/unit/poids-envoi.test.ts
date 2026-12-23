import { describe, expect, it } from "vitest";
import { envoiRefuse } from "@/lib/web/poids-envoi";

const f = (name: string, mo: number) => ({ name, size: mo * 1024 * 1024 });

describe("envoi refusé avant de partir", () => {
  it("laisse passer jusqu'à la limite", () => {
    expect(envoiRefuse([])).toBeNull();
    expect(envoiRefuse([f("scan.pdf", 5)])).toBeNull();
    expect(envoiRefuse([f("a.jpg", 2), f("b.jpg", 3)])).toBeNull();
  });
  it("refuse un fichier vide, pas un champ laissé vide", () => {
    expect(envoiRefuse([f("", 0)])).toBeNull();
    expect(envoiRefuse([f("attestation.jpg", 0)])).toContain("« attestation.jpg » est vide");
  });
  it("nomme le fichier trop lourd", () => {
    expect(envoiRefuse([f("a.jpg", 1), f("scan.pdf", 8.6)])).toContain("« scan.pdf » est trop lourd : 8,6 Mo");
  });
  it("plusieurs fichiers corrects mais trop lourds ensemble : à envoyer en plusieurs fois", () => {
    expect(envoiRefuse([f("a.jpg", 3), f("b.jpg", 4)])).toMatch(/^Ces 2 fichiers font 7 Mo ensemble/);
  });
});
