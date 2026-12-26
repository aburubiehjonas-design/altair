import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";

// Audit design, tour 4 : au téléphone, les formulaires rares et les détails se déplient d'un geste (rien n'est retiré).
const FOLDS: [string, string][] = [
  ["src/components/finance/payroll-settings.tsx", "Voir et saisir les primes"],
  ["src/components/finance/payroll-settings.tsx", "Changer les paramètres de paie"],
  ["src/app/(app)/finance/mon-argent/page.tsx", "Voir le détail ligne par ligne"],
  ["src/app/(app)/administratif/affichage/page.tsx", "Remplir les informations à compléter"],
  ["src/app/(app)/ventes/analyse/page.tsx", "Voir par service, serveur, table et canal"],
];

describe("audit design tour 4 : pages longues au téléphone", () => {
  it.each(FOLDS)("%s : bloc « %s » replié au téléphone", (file, label) => {
    expect(lirePage(file)).toContain(`<PhoneFold label="${label}"`);
  });
  it("PhoneFold accepte une marge réservée au téléphone", () => {
    expect(readFileSync("src/components/ui/phone-fold.tsx", "utf8")).toContain("className?: string");
  });
});
