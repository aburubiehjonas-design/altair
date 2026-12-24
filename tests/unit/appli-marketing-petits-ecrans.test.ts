import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { underEntry } from "@/components/google/google-parent-shown";
import { GOOGLE_PAGES } from "@/components/google/google-pages";

const APP = "src/app/(app)";
const ecrans = [
  `${APP}/mes-fichiers/page.tsx`,
  `${APP}/reservations-google/page.tsx`,
  `${APP}/reputation/photos/page.tsx`,
  `${APP}/reputation/actualites/page.tsx`,
  `${APP}/reputation/actualites/nouvelle/page.tsx`,
  "src/components/social/network-views.tsx",
  "src/components/social/engagement-views.tsx",
];

/** Statistiques et comparaison de comptes : pages ouvertes sur ordinateur, où la phrase s'affiche en entier. */
const ORDINATEUR = /^(Instagram et Facebook réunis|Votre compte Instagram face à)/;

describe("Appli MARKETING sur petit écran (tour 12)", () => {
  it("les phrases d'introduction tiennent dans les deux lignes affichées au téléphone", () => {
    const phrases = ecrans.flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/^\s+description=(?:"([^"]+)"|\{`([^`]+)`\})/gm)].map((m) =>
        (m[1] ?? m[2]!).replace(/\$\{[^}]+\}/g, "00"),
      ),
    );
    expect(phrases.length).toBeGreaterThanOrEqual(8);
    expect(phrases.filter((p) => p.length > 85 && !ORDINATEUR.test(p))).toEqual([]);
  });

  it("les champs grandissent avec le texte du téléphone, sans descendre sous 16 px (zoom d'iOS)", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/select, textarea \{ font-size: clamp\(16px, 1rem, 22px\); \}/);
  });

  it("le lien vers la page parente est masqué d'emblée quand le bouton « Page ▾ » la montre", () => {
    expect(underEntry("/reputation/actualites/nouvelle", GOOGLE_PAGES)).toBe(true);
    expect(underEntry("/reputation/actualites", GOOGLE_PAGES)).toBe(false);
    expect(underEntry("/reputation/reponses", GOOGLE_PAGES)).toBe(false);
  });
});
