import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";

/**
 * Appli HACCP, tour 51 : le navigateur peut traduire la page pour un salarié étranger. Une option de liste sans `value`
 * envoie alors son texte traduit, et un prénom peut être traduit (« Rose » devient une fleur).
 */
describe("page traduite par le navigateur", () => {
  it("chaque option de liste envoie une valeur fixe, jamais son texte", () => {
    const sansValeur = globSync("src/**/*.tsx").flatMap((fichier) =>
      [...readFileSync(fichier, "utf8").matchAll(/<option\b((?:[^>{]|\{[^}]*\})*)>/g)]
        .filter(([, attributs]) => !/\bvalue=/.test(attributs!) && !/\bdisabled\b/.test(attributs!))
        .map(([balise]) => `${fichier} : ${balise}`),
    );
    expect(sansValeur).toEqual([]);
  });

  it("les prénoms à toucher ne sont jamais traduits", () => {
    const prenoms = (fichier: string) => lirePage(fichier).split('translate="no"').length - 1;
    expect(prenoms("src/app/tablette/haccp-who-bar.tsx")).toBe(2);
    expect(prenoms("src/app/(app)/haccp/etiquettes/label-form.tsx")).toBe(1);
    expect(prenoms("src/app/(app)/haccp/thermometres/thermo-forms.tsx")).toBe(1);
  });
});
