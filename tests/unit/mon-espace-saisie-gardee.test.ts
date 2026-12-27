import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lire = (p: string) => readFileSync(p, "utf8");

/** Appli Planning, tour 33 : connexion expirée pendant une demande, la saisie disparaissait sans un mot. */
describe("Mon espace garde la saisie quand la connexion expire", () => {
  it("le cadre monte KeepInput au nom de la personne et de la société", () => {
    expect(lire("src/app/mon-planning/layout.tsx")).toContain(
      "<KeepInput owner={`${s.user.id}:${ctx.organizationId}`} />",
    );
  });
  it("numéro de sécurité sociale et IBAN jamais gardés dans l'appareil", () => {
    expect(lire("src/app/mon-planning/moi/complete-file.tsx")).toMatch(
      /data-secret=\{k === "iban" \|\| k === "socialSecurity"/,
    );
    const fiche = lire("src/app/(app)/equipe/employee-sections.tsx");
    for (const n of ["socialSecurity", "iban"])
      expect(fiche, n).toMatch(new RegExp(`name="${n}"\\s+autoComplete="off"\\s+data-secret`));
  });
});
