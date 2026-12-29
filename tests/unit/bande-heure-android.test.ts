import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Script de fabrication des applis (Node seul, sans types) : chargé par son chemin.
const script = "../../mobile/scripts/bande-heure-android.mjs";
const { bandeClaire } = (await import(/* @vite-ignore */ script)) as {
  bandeClaire: (s: string, gris: string) => string;
};

/** Thème du gabarit Android de Capacitor 9. */
const GABARIT = `<resources>
    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowNoTitle">true</item>
        <item name="android:background">@null</item>
    </style>
</resources>`;

describe("bande de l'heure sur Android 15 et plus (C11-200)", () => {
  it("reste claire quand le téléphone est en mode sombre", () => {
    const s = bandeClaire(GABARIT, "#f3f4f6");
    expect(s).not.toContain("DayNight");
    expect(s).toContain('<item name="android:windowBackground">#f3f4f6</item>');
    expect(bandeClaire(s, "#f3f4f6")).toBe(s);
  });

  it("s'arrête si le gabarit change, au lieu de livrer une bande noire", () => {
    expect(() => bandeClaire("<resources></resources>", "#f3f4f6")).toThrow(/inattendu/);
  });

  it("est appliquée à la fabrication, avec des boutons du bas foncés", () => {
    const s = readFileSync("mobile/scripts/build-app.mjs", "utf8");
    expect(s).toContain("bandeClaire(s, GRIS_EN_TETE)");
    expect(s).toContain('SystemBars: { style: "LIGHT" }');
  });
});
