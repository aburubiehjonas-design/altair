import { globSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { DomainError, raisonLisible } from "@/lib/errors";

// Audit 360° du 23/12/2026, chantier 13 (C13-046) : une panne ne montre jamais la requête envoyée à la base.
describe("raison d'un échec montrée à l'écran", () => {
  const zod = z.object({ a: z.string("Nom obligatoire") }).safeParse({}).error;
  it.each([
    ["un refus", new DomainError("Ce mois est clôturé."), "Ce mois est clôturé."],
    ["une saisie", zod, "Nom obligatoire"],
    ["un lecteur de saisie", new Error("Montant invalide"), "Montant invalide"],
  ])("%s garde sa raison", (_n, e, attendu) => {
    expect(raisonLisible(e, "Panne")).toBe(attendu);
  });

  it.each([
    ["base", new Error("Failed query: insert …\nparams: Dupont", { cause: new Error("duplicate key") })],
    ["bogue", new TypeError("Cannot read properties of undefined")],
    ["autre chose", "texte"],
    ["rien", null],
  ])("une panne (%s) reste au journal", (_n, e) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(raisonLisible(e, "Panne")).toBe("Panne");
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it("aucune adresse du site ne répond avec le texte brut d'une erreur", () => {
    const bruts = globSync("src/app/**/route.ts").filter((f) =>
      /new Response\(\s*(\w+) instanceof Error \? \1\.message/.test(readFileSync(f, "utf8")),
    );
    expect(bruts).toEqual([]);
  });
});
