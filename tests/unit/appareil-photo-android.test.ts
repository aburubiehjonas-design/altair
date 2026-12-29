import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

/**
 * Tour 211 : l'application Android (Capacitor, BridgeWebChromeClient) n'ouvre l'appareil photo que pour un champ `capture` qui
 * accepte exactement `image/*`. Avec « image/jpeg,image/png,image/webp », elle ouvrait les fichiers du téléphone.
 */
const fichiers = globSync("src/**/*.tsx").map((f) => ({ f, s: readFileSync(f, "utf8") }));

it("chaque champ qui ouvre l'appareil photo accepte image/*", () => {
  const champs = fichiers.flatMap(({ f, s }) =>
    [...s.matchAll(/<(?:input|Input|PhoneFileInput)\b(?:(?!\/>)[\s\S])*?capture="environment"(?:(?!\/>)[\s\S])*/g)].map(
      (m) => ({ f, balise: m[0], partage: m[0].includes("{...input}") && s.includes('accept: "image/*"') }),
    ),
  );
  expect(champs.length).toBeGreaterThan(9);
  expect(champs.filter((c) => !c.partage && !c.balise.includes('accept="image/*"')).map((c) => c.f)).toEqual([]);
});

it("les documents HACCP et les photos d'étiquette ont leur bouton appareil photo dans l'appli Android", () => {
  for (const f of [
    "src/components/team/phone-file-input.tsx",
    "src/components/haccp/doc-strip.tsx",
    "src/app/(app)/haccp/tracabilite/photo-picker.tsx",
  ])
    expect(readFileSync(f, "utf8"), f).toContain("<AppareilPhoto pour=");
});
