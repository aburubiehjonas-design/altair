import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MODULE_SETTINGS } from "@/lib/shell/module-settings";
import { lirePage } from "../lire-page";

/** Mon compte et Réglages des modules en une colonne (v0.636.1, demande de Jonas du 19/12/2026). */
describe("Mon compte et Modules, minimalistes", () => {
  const profil = lirePage("src/app/(app)/profil/page.tsx");
  const modules = readFileSync("src/app/(app)/administration/modules/page.tsx", "utf8");
  it("une seule colonne, plus de grille de cartes", () => {
    for (const src of [profil, modules]) expect(src).toContain("<SettingsPage");
    // Les formulaires ouverts sur place (forms.tsx) peuvent avoir deux colonnes, pas la page ni ses lignes.
    const lignes = ["page", "identite", "double-authentification", "etablissement"].map((f) =>
      readFileSync(`src/app/(app)/profil/${f}.tsx`, "utf8"),
    );
    for (const src of [...lignes, modules]) expect(src).not.toMatch(/grid-cols-2/);
  });
  it("Mon compte mène à tout ce qu'a l'établissement", () => {
    for (const href of [
      "/administration",
      "/administration/membres",
      "/administration/modules",
      "/administration/connexions",
      "/administration/journal",
      "/notifications/preferences",
      "/aide/applications",
    ])
      expect(profil).toContain(`href="${href}"`);
  });
  it("chaque réglage de module a son icône", () => {
    for (const c of MODULE_SETTINGS)
      for (const l of c.links) if (!l.href.endsWith("/appareils")) expect(modules, l.href).toContain(`"${l.href}"`);
  });
  it("un salarié a les mêmes gestes sur son compte, et un mot de passe affiché reste un secret", () => {
    const salarie = readFileSync("src/app/mon-planning/compte/page.tsx", "utf8");
    for (const row of ["LoginForm", "PasswordForm", "NameRow", "DevicesRow", "MyDataGroup", "LogoutButton"]) {
      expect(profil, row).toContain(`<${row}`);
      expect(salarie, row).toContain(`<${row}`);
    }
    // Affiché en clair, le champ n'est plus de type « password » : `data-secret` l'exclut de la saisie gardée.
    expect(readFileSync("src/components/ui/password-input.tsx", "utf8")).toContain("data-secret className");
    expect(readFileSync("src/app/(app)/profil/forms.tsx", "utf8")).not.toContain('type="password"');
  });
});
