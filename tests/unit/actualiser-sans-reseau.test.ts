import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Sans réseau, `router.refresh()` recharge toute la page : le navigateur affiche son écran d'erreur et la saisie est perdue,
 * alors que le message disait qu'elle était gardée (audit 360°, C14-194). Après un envoi qui peut échouer faute de réseau,
 * la page ne s'actualise que si le serveur a répondu.
 */
const ECRANS = [
  "src/app/(app)/plateforme/phototheque/etat.ts",
  "src/app/(app)/plateforme/phototheque/uploader.tsx",
  "src/app/(app)/haccp/importer/import-form.tsx",
  "src/app/(app)/haccp/tracabilite/rafale-photos.ts",
  "src/app/(app)/achats/mercuriales/categories/categories-etat.ts",
  "src/components/haccp/doc-strip.tsx",
];

describe("Un envoi coupé ne recharge pas la page (C14-194)", () => {
  it.each(ECRANS)("%s", (f) => {
    const src = readFileSync(f, "utf8");
    const refresh = src.split("\n").filter((l) => l.includes("router.refresh()"));
    expect(refresh.length).toBeGreaterThan(0);
    for (const l of refresh) expect(l).toMatch(/if \(.*!(coupure|estMessageCoupure\(r\.message\))\)/);
    expect(src).toMatch(/estCoupureReseau|envoiPerdu|estMessageCoupure/);
  });
});
