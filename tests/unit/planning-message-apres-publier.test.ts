import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lire = (f: string) => readFileSync(`src/app/(app)/planning/${f}`, "utf8");

/** La réponse à « Publier » reste à l'écran : elle ne doit pas cacher les messages des gestes suivants (parcours 04). */
describe("planning : messages après « Publier »", () => {
  it("le message d'un geste passe devant la réponse à « Publier », jamais l'inverse", () => {
    expect(lire("editors.tsx")).toContain("[body:has([data-planning-toast])_&]:hidden");
    expect(lire("grille/gestes.tsx")).not.toContain("data-publish-result");
  });
});
