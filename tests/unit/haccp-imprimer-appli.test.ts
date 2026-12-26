import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { isAppFileRoute } from "@/lib/pwa/app-files";

/** Tour 84 : dans une appli de téléphone, l'impression du navigateur n'existe pas ; chaque bouton donne un PDF. */
it("HACCP : chaque bouton « Imprimer » a son PDF, ouvert hors de la vue web", () => {
  const pages = globSync("src/app/(app)/haccp/**/*.tsx").map((f) => readFileSync(f, "utf8"));
  const boutons = pages.flatMap((c) => [...c.matchAll(/<PrintButton\b([^>]*)/g)].map((m) => m[1]!));
  expect(boutons.length).toBeGreaterThan(1);
  expect(boutons.filter((b) => !b.includes("pdf="))).toEqual([]);
  expect(pages.filter((c) => c.includes("window.print("))).toEqual([]);
  for (const p of ["/haccp/receptions/x/pdf", "/haccp/checklists/resultats/x/pdf"])
    expect(isAppFileRoute(p)).toBe(true);
  for (const p of ["/haccp/receptions/x", "/haccp/checklists/resultats/x"]) expect(isAppFileRoute(p)).toBe(false);
});
