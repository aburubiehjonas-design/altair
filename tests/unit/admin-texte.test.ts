import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cleanAssistanceReason } from "@/lib/platform/assistance";
import { memeNom, uneLigne } from "@/lib/platform/texte";
import { cleanDemande, groupManagerSchema } from "@/lib/services/account/establishment-groups";

describe("Administration ALTAIR : texte collé (C14-117, C14-118)", () => {
  it("caractères invisibles, accents décomposés et espaces doublés sont remis en ordre", () => {
    expect(uneLigne("  Cafe\u0301\u200B du\u00A0\u00A0Parc\r\n\uFEFF")).toBe("Café du Parc");
    expect(uneLigne("Chez Léo 👨‍🍳")).toBe("Chez Léo 👨‍🍳");
    expect(cleanDemande("\u200B\u200B\u200B\u200B\u200B")).toBeNull();
    expect(cleanAssistanceReason("appel\u200B du\ngérant")).toBe("appel du gérant");
    expect(groupManagerSchema.parse({ name: "Léa\u200B  Test", email: " Lea@Exemple.fr\u200B" })).toEqual({
      name: "Léa Test",
      email: "lea@exemple.fr",
    });
    expect(() => groupManagerSchema.parse({ name: "\u200B\u200B\u200B", email: "lea@exemple.fr" })).toThrow();
  });

  it("nom retapé : l'apostrophe du clavier et les espaces doublés ne bloquent plus, un autre nom si", () => {
    expect(memeNom("L'Atelier  du Parc", "L’Atelier du Parc")).toBe(true);
    expect(memeNom("L’Atelier du Parc", "L'Atelier  du Parc ")).toBe(true);
    expect(memeNom("L'atelier du Parc", "L’Atelier du Parc")).toBe(false);
    expect(memeNom("", "L’Atelier")).toBe(false);
  });

  it("les quatre suppressions comparent le nom de la même façon", () => {
    for (const f of [
      "platform/platform-admin",
      "account/establishment-deletion",
      "account/account-closure",
      "account/company-deletion",
    ])
      expect(readFileSync(`src/lib/services/${f}.ts`, "utf8")).toContain("!memeNom(input.confirmName, ");
  });

  it("« Se connecter » : un numéro différent pour chaque bouton de la même page (C14-119)", () => {
    expect(readFileSync("src/app/(app)/plateforme/assist-button.tsx", "utf8")).toContain("const key = useId();");
  });
});
