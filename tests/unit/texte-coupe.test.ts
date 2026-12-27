import { expect, it } from "vitest";
import { lirePage } from "../lire-page";
import { texteCoupe } from "@/lib/web/texte-coupe";

// Tour 115 de l'appli HACCP : un texte collé ou dicté trop long perdait sa fin sans un mot.
it("un champ de texte plein le dit, un code ou un champ sans limite jamais", () => {
  expect(texteCoupe({ maxLength: 300, value: "a".repeat(300) })).toContain("300 caractères");
  expect(texteCoupe({ maxLength: 300, value: "a".repeat(299) })).toBeNull();
  expect(texteCoupe({ maxLength: 8, value: "12345678" })).toBeNull();
  expect(texteCoupe({ maxLength: -1, value: "abc" })).toBeNull();
  expect(texteCoupe(null)).toBeNull();
});

it("l'action corrective d'un relevé a la même limite que le serveur, sinon le relevé entier est refusé", () => {
  expect(lirePage("src/app/(app)/haccp/round-form.tsx")).toMatch(/name=\{`a:\$\{r\.id\}`\}\s+maxLength=\{500\}/);
});
