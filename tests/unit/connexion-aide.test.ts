import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

/** Tour 75 (audit 360°, chantier 17) : toute l'aide s'ouvre une fois connecté ; qui reste dehors doit en avoir une aussi. */
it("connexion et mot de passe oublié : l'aide mène à la page Assistance", () => {
  for (const page of ["src/app/login/page.tsx", "src/app/mot-de-passe-oublie/page.tsx"])
    expect(readFileSync(page, "utf8"), page).toContain("<ConnexionAide />");
  const aide = readFileSync("src/components/help/connexion-aide.tsx", "utf8");
  expect(aide).toContain('href="/assistance"');
  expect(aide).toContain('href="/mot-de-passe-oublie"');
  expect(aide).toContain("LOCK_MINUTES");
  expect(readFileSync("src/app/acces-arrete/page.tsx", "utf8")).toContain('href="/assistance"');
});
