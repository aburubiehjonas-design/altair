import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validatePasswordPolicy } from "@/lib/services/core/auth";

// Audit 360°, chantier 18, tour 2 (C18-026) : « jo@… » faisait refuser presque tous les mots de passe contenant « jo ».
describe("mot de passe et adresse e-mail", () => {
  it("une adresse courte n'interdit rien, une adresse reconnaissable reste refusée", () => {
    expect(validatePasswordPolicy("Bonjour-Restaurant-26", { email: "jo@exemple.test" })).toBeNull();
    expect(validatePasswordPolicy("Un-Deux-Trois-2026", { email: "a@exemple.test" })).toBeNull();
    expect(validatePasswordPolicy("Camille-Secret-26", { email: "camille@exemple.test" })).toMatch(/adresse e-mail/);
    expect(validatePasswordPolicy("Camille-Secret-26")).toBeNull();
  });

  it("ni le nom d'utilisateur, ni prénom et nom, que tout collègue connaît (C18-068)", () => {
    const qui = { email: "contact@exemple.test", username: "lea.martin", displayName: "Léa  Martin-Durand" };
    expect(validatePasswordPolicy("Lea.Martin-1985", qui)).toMatch(/nom d'utilisateur/);
    for (const pw of ["LeaMartinDurand", "léa martin durand 85", "Martin.Durand_Léa1985"])
      expect(validatePasswordPolicy(pw, qui), pw).toMatch(/prénom et votre nom/);
    // Un prénom seul, un nom court ou un nom d'un seul mot n'interdisent rien.
    expect(validatePasswordPolicy("Tartine-Lea-Orage", qui)).toBeNull();
    expect(validatePasswordPolicy("Colinaire-Orage-26", { displayName: "Li Na" })).toBeNull();
    expect(validatePasswordPolicy("Brasserie-Orage-26", { displayName: "Brasserie" })).toBeNull();
    expect(validatePasswordPolicy("Tartine-Orage-26", { username: null, displayName: "" })).toBeNull();
  });

  it("la même règle au changement, au lien reçu, à l'invitation et à l'inscription", () => {
    for (const [f, appel] of [
      ["account/account", "validatePasswordPolicy(input.next, u)"],
      ["account/password-reset", "validatePasswordPolicy(password, r.user)"],
      ["account/signup", "validatePasswordPolicy(v.password, { email: v.email, displayName:"],
      ["team/employee-invitations", "validatePasswordPolicy(password, u)"],
      ["team/employee-acces", "validatePasswordPolicy(password, u)"],
      ["team/employee-acces", "validatePasswordPolicy(pw, user)"],
    ])
      expect(readFileSync(`src/lib/services/${f}.ts`, "utf8")).toContain(appel);
  });
});
