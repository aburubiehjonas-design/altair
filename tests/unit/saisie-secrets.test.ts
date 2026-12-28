import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { lireFormulaire, rappelSecrets } from "@/lib/web/saisie-gardee";

/** Session expirée sur « Nouveau salarié » : l'IBAN et le n° de sécurité sociale revenaient vides sans un mot (C11-183). */
class Entree {
  constructor(
    readonly name: string,
    readonly type: string,
    readonly value: string,
    readonly etiquette: string,
    readonly secret = false,
  ) {}
  get labels() {
    return [{ textContent: this.etiquette }];
  }
  getAttribute() {
    return null;
  }
  matches() {
    return this.secret || this.type === "password";
  }
}
const formulaire = (...elements: Entree[]) =>
  ({ elements, querySelectorAll: () => [], querySelector: () => null }) as unknown as HTMLFormElement;

beforeAll(() => {
  vi.stubGlobal("HTMLInputElement", Entree);
  vi.stubGlobal("HTMLTextAreaElement", class {});
  vi.stubGlobal("HTMLSelectElement", class {});
});
afterAll(() => vi.unstubAllGlobals());

describe("secrets d'une saisie gardée", () => {
  const lu = () =>
    lireFormulaire(
      formulaire(
        new Entree("lastName", "text", "Martin", "Nom *"),
        new Entree("socialSecurity", "text", "2 85 05", "N° de sécurité sociale", true),
        new Entree("iban", "text", "", "IBAN", true),
        new Entree("password", "password", "motdepasse", "Mot de passe", true),
      ),
    );
  it("retient le nom des champs à retaper, jamais ce qui y était écrit", () => {
    expect(lu().aRetaper).toEqual(["N° de sécurité sociale"]);
    expect(JSON.stringify(lu())).not.toMatch(/2 85 05|motdepasse/);
    expect(lu().champs.map((c) => c.name)).toEqual(["lastName"]);
  });
  it("le message le dit, et rien quand aucun secret n'était rempli", () => {
    expect(rappelSecrets(lu())).toBe(" Par sécurité, à retaper : N° de sécurité sociale.");
    expect(rappelSecrets({})).toBe("");
    expect(lireFormulaire(formulaire(new Entree("lastName", "text", "Martin", "Nom *"))).aRetaper).toBeUndefined();
  });
});
