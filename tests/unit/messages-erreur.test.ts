import { globSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmptyState } from "@/components/ui/primitives";
import { DomainError, NotFoundError } from "@/lib/errors";

/** Audit 360°, chantier 17 (Aide), tour 10 : un message dit quoi faire, sans mot de technicien. */
describe("Messages d'erreur : la personne sait quoi faire", () => {
  it("« introuvable » seul propose de recharger la page ; un message déjà expliqué ne change pas", () => {
    expect(new NotFoundError("Charge introuvable.").message).toBe(
      "Charge introuvable. Rechargez la page : elle a changé entre-temps.",
    );
    expect(new DomainError("Facture introuvable ou déjà annulée.").message).toMatch(/Rechargez la page/);
    for (const m of ["En-tête introuvable : il faut une colonne « Prix ».", "Stock insuffisant."])
      expect(new DomainError(m).message).toBe(m);
    const once = new DomainError("Charge introuvable.").message;
    expect(new DomainError(once).message).toBe(once);
  });

  it("« invalide », « illisible » ou « inconnu » seul dit aussi quoi faire (tour 17)", () => {
    expect(new DomainError("Mois invalide.").message).toBe("Mois invalide. Vérifiez cette case, puis recommencez.");
    expect(new DomainError("Fournisseur inconnu.").message).toMatch(/Rechargez la page/);
    const deja = "E-mail invalide : il manque le @.";
    expect(new DomainError(deja).message).toBe(deja);
    const deux = new DomainError("Mois invalide.").message;
    expect(new DomainError(deux).message).toBe(deux);
  });

  it("les actions ne s'arrêtent jamais au constat ni à « vous n'avez pas le droit »", () => {
    const seen = globSync("src/app/**/*.{ts,tsx}")
      .filter((f) => !f.includes("/plateforme/"))
      .flatMap((f) =>
        [
          ...readFileSync(f, "utf8").matchAll(
            /(?:message|error|title)[:=] ?"(?:[^".:]*\b(?:invalide|inconnue?|illisible)\.|Vous n'avez pas le droit[^".]*\.|Accès refusé\.)"/g,
          ),
        ].map((m) => `${f} : ${m[0]}`),
      );
    expect(seen).toEqual([]);
  });

  it("un compte sans établissement apprend à qui s'adresser", () => {
    const html = (title: string) => renderToStaticMarkup(createElement(EmptyState, { title }));
    expect(html("Aucun établissement accessible")).toContain("Demandez à la direction");
    expect(html("Aucun ticket")).not.toContain("Demandez à la direction");
  });

  it("aucun format de date informatique dans un refus de saisie", () => {
    const seen = globSync("src/lib/services/**/*.ts")
      .filter((f) => !f.includes("services/platform"))
      .flatMap((f) =>
        [...readFileSync(f, "utf8").matchAll(/"[^"\n]*AAAA-MM-JJ[^"\n]*"/g)].map((m) => `${f} : ${m[0]}`),
      );
    expect(seen).toEqual([]);
  });
});
