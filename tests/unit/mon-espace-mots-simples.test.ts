/**
 * Mon espace se lit aussi quand on lit mal le français (tour 251) : ces tournures de bureau ne reviennent pas dans les
 * pages, les réponses et les refus que voit le salarié.
 */
import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const FICHIERS = [
  ...globSync("src/app/mon-planning/**/*.{ts,tsx}"),
  ...globSync("src/components/team/my-space/*.tsx"),
  "src/app/(app)/moi/pointer/phone.tsx",
  "src/lib/services/team/employee-demandes.ts",
  "src/lib/services/team/transport-salarie.ts",
  "src/lib/services/team/clock-telephone.ts",
  "src/lib/services/team/clock-qr.ts",
];
const BUREAU =
  /Erreur technique|fait foi|à titre indicatif|Solde N\b|relié à aucune fiche|n'est pas activé dans cet établissement|précède le début|Format accepté/;

it("aucune tournure de bureau dans ce que lit le salarié", () => {
  expect(FICHIERS.length).toBeGreaterThan(40);
  const trouves = FICHIERS.flatMap((f) =>
    readFileSync(f, "utf8")
      .split("\n")
      // Les commentaires du code peuvent les citer.
      .filter((l) => !/^\s*(?:\/\/|\/?\*|\{\/\*)/.test(l) && BUREAU.test(l))
      .map((l) => `${f} : ${l.trim()}`),
  );
  expect(trouves).toEqual([]);
});
