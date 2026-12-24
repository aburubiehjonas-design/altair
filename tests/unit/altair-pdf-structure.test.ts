import { describe, expect, it } from "vitest";
import { imagePixels, withLostContent } from "@/lib/pdf-engine/structure";

const logo = { object: "7 0 R", width: 100, height: 50 };

describe("vérification de la structure d'un PDF", () => {
  it("compte une image partagée une seule fois", () => {
    expect(imagePixels([{ images: [logo] }, { images: [logo, { object: "8 0 R", width: 10, height: 10 }] }])).toBe(
      5100,
    );
    expect(imagePixels([{}, { images: [{}] }])).toBe(0);
  });
  it("un contenu de page perdu est un fichier abîmé, une image perdue reste un avertissement", () => {
    const found = (id: string) => ({
      state: "avertissements" as const,
      messages: [`WARNING: a.pdf (offset 70): error decoding stream data for object ${id}: stream inflate`],
    });
    const pages = [{ contents: ["6 0 R"], images: [logo] }];
    expect(withLostContent(found("6 0"), pages).state).toBe("abimee");
    expect(withLostContent(found("7 0"), pages).state).toBe("avertissements");
    expect(withLostContent(found("16 0"), pages).state).toBe("avertissements");
  });
});
