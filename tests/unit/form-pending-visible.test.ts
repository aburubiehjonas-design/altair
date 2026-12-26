import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";

const src = readFileSync("src/components/ui/form-pending.tsx", "utf8");
const prenoms = readFileSync("src/app/tablette/haccp-who-bar.tsx", "utf8");

describe("un prénom touché réagit tout de suite (appli HACCP, tour 97)", () => {
  it("le bouton désactivé pendant l'envoi pâlit, puis retrouve son aspect", () => {
    expect(src).toMatch(/b\.disabled = true;\s+b\.style\.opacity = "0\.5"/);
    expect(src).toMatch(/b\.disabled = false;\s+b\.style\.opacity = ""/);
  });
  it("chaque prénom de la tablette porte ce témoin d'envoi", () => {
    expect(prenoms.match(/<FormPending \/>/g)).toHaveLength(prenoms.match(/<form /g)!.length);
  });
  it("changer de restaurant ou se déconnecter montre aussi que c'est parti", () => {
    const lire = (f: string) => readFileSync(f, "utf8");
    expect(lire("src/components/shell/restaurant-switcher.tsx")).toContain("<FormFade />");
    expect(lire("src/components/shell/org-switcher-select.tsx")).toContain("<FormFade />");
    for (const f of ["src/app/(app)/layout.tsx", "src/components/shell/app-not-included.tsx"]) {
      const sorties = lirePage(f).match(/<form action=\{logoutAction\}[^>]*>\s*<\w+/g)!;
      expect(sorties.length).toBeGreaterThan(0);
      for (const x of sorties) expect(x).toMatch(/<FormPending$/);
    }
  });
});
