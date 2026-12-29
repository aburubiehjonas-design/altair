import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync("src/app/assistance/page.tsx", "utf8")
  .replace(/&apos;/g, "'")
  .replace(/\s+/g, " ");
const profil = readFileSync("src/app/(app)/profil/compte-lignes.tsx", "utf8");

// Adresse « Support URL » des stores : ce qu'elle annonce doit exister dans l'application.
describe("page Assistance", () => {
  it("dit qu'un salarié supprime lui-même son compte, avec le nom exact du bouton", () => {
    expect(profil).toContain('label="Supprimer mon compte"');
    expect(page).toContain("« Supprimer mon compte »");
    expect(page).not.toContain("Salarié : demandez-le à votre restaurant");
  });
  it("le téléphone s'appelle d'un toucher et chaque question est un titre", () => {
    expect(page).toContain("href={telHref(phone)}");
    expect(page.match(/<Question /g)).toHaveLength(7);
    expect(page).toContain("<h3 ");
  });
  it("ne propose jamais de créer un compte (règle Apple 3.1.1)", () => {
    expect(page).not.toMatch(/\/inscription|[Cc]réer (un|mon) compte/);
  });
  it("la suppression du compte, adresse donnée aux boutiques, est ouverte sans rien toucher", () => {
    expect(page).toMatch(/<Question icon=\{UserX\} title="[^"]+" id="supprimer-mon-compte" open/);
  });
  it("le message d'aide est déjà commencé", () => {
    expect(page).toContain("&body=${encodeURIComponent(MAIL_BODY)}");
  });
  it("la durée du lien de mot de passe est celle de l'écran « Mot de passe oublié »", () => {
    expect(page).toContain("valable une heure");
    expect(readFileSync("src/app/mot-de-passe-oublie/forgot-form.tsx", "utf8")).toContain("valable 1 heure");
  });
});
