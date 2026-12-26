import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const barre = readFileSync("src/components/shell/nav-progress.tsx", "utf8");
const css = readFileSync("src/app/globals.css", "utf8");

describe("un toucher se voit même quand le réseau est lent (applis, tour 93)", () => {
  it("la barre d'ouverture recouvre le liseré de la marque, de la même couleur qu'elle", () => {
    const classe = barre.match(/className="(nav-progress [^"]+)"/)![1]!;
    expect(classe).toContain("bg-surface");
    expect(classe).toContain("top-[env(safe-area-inset-top)]");
  });
  it("l'onglet touché s'allume aussitôt et s'éteint à l'arrivée de la page", () => {
    expect(barre).toContain('a.setAttribute(OUVERTURE, "")');
    expect(barre.match(/removeAttribute\(OUVERTURE\)/g)).toHaveLength(2);
    expect(css).toContain("nav.fixed.bottom-0 a[data-ouverture]:not([aria-current])");
  });
});
