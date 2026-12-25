import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Tour 69 : restaurant tout neuf. Le responsable lisait « Demandez à votre responsable d'ajouter les frigos » juste au-dessus
 * de son propre bouton « Ajouter les équipements ». Le conseil suit les droits de la personne.
 */
describe("écrans HACCP vides : « demandez à votre responsable » seulement à qui ne peut pas le faire", () => {
  const pages = globSync("src/app/(app)/haccp/**/page.tsx").filter((f) =>
    /demandez à votre responsable/i.test(readFileSync(f, "utf8")),
  );
  it("les pages concernées sont bien trouvées", () => expect(pages.length).toBeGreaterThan(3));
  it.each(pages)("%s", (f) => {
    for (const ligne of readFileSync(f, "utf8").split("\n"))
      if (/demandez à votre responsable/i.test(ligne)) expect(ligne.trim()).toMatch(/^([?:] )?["`]/);
  });
});
