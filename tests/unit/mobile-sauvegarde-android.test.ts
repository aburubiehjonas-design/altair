import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error module JavaScript sans types
import { REGLES_EXTRACTION, sansCopie } from "../../mobile/scripts/sauvegarde-android.mjs";

/** C13-063 : la session de l'appli ne suit ni une sauvegarde ni la copie vers un nouveau téléphone Android. */
describe("appli Android : rien à copier", () => {
  const manifeste = (attributs: string) =>
    `<manifest>\n    <application${attributs}\n        android:label="x">\n        <activity /></application>\n</manifest>`;

  it.each(["", ' android:allowBackup="true"', ' android:dataExtractionRules="@xml/autre" android:allowBackup="false"'])(
    "attributs posés une seule fois (départ :%s)",
    (depart) => {
      const m = sansCopie(manifeste(depart)) as string;
      expect(m.match(/android:allowBackup="false"/g)).toHaveLength(1);
      expect(m.match(/android:allowBackup=/g)).toHaveLength(1);
      expect(m.match(/android:dataExtractionRules="@xml\/altair_extraction"/g)).toHaveLength(1);
      expect(m.match(/android:dataExtractionRules=/g)).toHaveLength(1);
      expect(m).toContain('android:label="x"');
      expect(sansCopie(m)).toBe(m);
    },
  );
  it("un manifeste inattendu arrête la fabrication", () => expect(() => sansCopie("<manifest/>")).toThrow());
  it("les deux modes sont couverts, et une seule règle qui ne nomme rien de réel", () => {
    for (const mode of ["cloud-backup", "device-transfer"])
      expect(REGLES_EXTRACTION).toMatch(
        new RegExp(`<${mode}>\\s*<include [^>]*altair-rien-a-copier[^>]*>\\s*</${mode}>`),
      );
  });
  it("la fabrication de l'appli s'en sert", () => {
    const s = readFileSync("mobile/scripts/build-app.mjs", "utf8");
    expect(s).toContain("res/xml/altair_extraction.xml");
    expect(s).toMatch(/AndroidManifest\.xml", sansCopie\)/);
  });
});
