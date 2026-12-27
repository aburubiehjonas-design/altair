import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Audit 360°, chantier 10, C10-108 : un flou posé sur tout l'écran derrière une fenêtre coûtait 100 à 200 ms à chaque
 * ouverture et fermeture sur un ordinateur sans carte graphique. Le voile seul suffit ; une petite barre peut rester floue.
 */
const fichiers = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx$/.test(f));

describe("Voile derrière les fenêtres (C10-108)", () => {
  it("ne floute jamais tout l'écran", () => {
    const flous = fichiers.filter((f) =>
      (readFileSync(join("src", f), "utf8").match(/"[^"\n]*backdrop-blur[^"\n]*"/g) ?? []).some(
        (c) => /backdrop:backdrop-blur/.test(c) || /(^|["\s])inset-0(["\s]|$)/.test(c),
      ),
    );
    expect(flous).toEqual([]);
  });

  it("garde un voile derrière la recherche et les confirmations", () => {
    for (const f of ["components/shell/quick-search-aide.tsx", "components/ui/confirm-dialog.tsx"])
      expect(readFileSync(join("src", f), "utf8")).toContain("backdrop:bg-fg/30");
  });
});

describe("Contrôle des commandes (C10-109)", () => {
  it("écrit assez d'avoirs d'un coup pour que le filtre du dessous ne descende pas sous les yeux", () => {
    const page = readFileSync("src/app/(app)/achats/controle/page.tsx", "utf8");
    const first = Number(/<StagedRows\s+first=\{(\d+)\}/.exec(page)?.[1]);
    expect(first).toBeGreaterThanOrEqual(30);
  });
});

describe("Halo du site public (C10-111)", () => {
  it("n'utilise pas de filtre de flou sur tout l'écran", () => {
    const css = readFileSync("src/app/decouvrir/site.css", "utf8");
    const regles = css.match(/\.st-aurora \{[^}]*\}/g) ?? [];
    expect(regles.length).toBeGreaterThan(1);
    for (const r of regles) expect(r).not.toContain("filter");
  });
});
