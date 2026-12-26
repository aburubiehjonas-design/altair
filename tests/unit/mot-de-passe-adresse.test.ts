import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validatePasswordPolicy } from "@/lib/services/core/auth";

// Audit 360°, chantier 18, tour 2 (C18-026) : « jo@… » faisait refuser presque tous les mots de passe contenant « jo ».
describe("mot de passe et adresse e-mail", () => {
  it("une adresse courte n'interdit rien, une adresse reconnaissable reste refusée", () => {
    expect(validatePasswordPolicy("Bonjour-Restaurant-26", "jo@exemple.test")).toBeNull();
    expect(validatePasswordPolicy("Un-Deux-Trois-2026", "a@exemple.test")).toBeNull();
    expect(validatePasswordPolicy("Camille-Secret-26", "camille@exemple.test")).toMatch(/adresse e-mail/);
    expect(validatePasswordPolicy("Camille-Secret-26")).toBeNull();
  });

  it("la même règle au changement, au lien reçu, à l'invitation et à l'inscription", () => {
    for (const [f, appel] of [
      ["account/account", "validatePasswordPolicy(input.next, u.email)"],
      ["account/password-reset", "validatePasswordPolicy(password, r.user.email)"],
      ["account/signup", "validatePasswordPolicy(v.password, v.email)"],
      ["team/employee-invitations", "validatePasswordPolicy(password, u.email)"],
    ])
      expect(readFileSync(`src/lib/services/${f}.ts`, "utf8")).toContain(appel);
  });
});
