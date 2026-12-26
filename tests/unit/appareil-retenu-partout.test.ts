import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// C18-073 : une session ouverte avec un mot de passe apprend l'appareil, sinon la connexion d'un intrus passe pour la première.
const actions = (d: string): string[] =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? actions(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : [],
  );
/** Changement d'espace d'une personne déjà connectée (assistance ALTAIR et retour) : pas une connexion. */
const SANS_CONNEXION = ["src/app/(app)/actions.ts", "src/app/(app)/plateforme/actions.ts"];

it("chaque page publique qui ouvre une session retient l'appareil", () => {
  const ouvrent = actions("src/app").filter((f) => readFileSync(f, "utf8").includes("await setSessionCookie("));
  const publiques = ouvrent.map((f) => f.replaceAll("\\", "/")).filter((f) => !SANS_CONNEXION.includes(f));
  expect(publiques.length).toBeGreaterThanOrEqual(4);
  for (const f of publiques) expect(readFileSync(f, "utf8"), f).toContain("await retenirAppareil(");
});
