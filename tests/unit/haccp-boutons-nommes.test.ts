import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Appli HACCP, tour 44 : au lecteur d'écran, vingt « Annuler » de suite ne disent pas ce qu'ils annulent. */
const RACINE = "src/app/(app)/haccp";
const pages = readdirSync(RACINE, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => ({ f, source: readFileSync(join(RACINE, f), "utf8") }));

describe("boutons répétés dans les listes HACCP", () => {
  it("chaque « Annuler » de liste nomme l'enregistrement concerné", () => {
    const appels = pages.flatMap(({ f, source }) =>
      [...source.matchAll(/<CancelForm\b[\s\S]*?\/>/g)].map((m) => ({ f, appel: m[0] })),
    );
    expect(appels.length).toBeGreaterThan(12);
    // Les fiches (un seul enregistrement à l'écran) ont un intitulé complet.
    const muets = appels.filter(({ appel }) => !/\bquoi=/.test(appel) && !/label="Annuler (cette|ce) /.test(appel));
    expect(muets).toEqual([]);
  });

  it("le nom complet est réservé au lecteur d'écran et reprend l'intitulé visible", () => {
    for (const f of ["cancel-form.tsx", "etiquettes/reprint-button.tsx"]) {
      expect(pages.find((p) => p.f === f)?.source).toContain("`${label} : ${quoi}`");
    }
  });
});
