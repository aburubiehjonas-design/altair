import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Audit vitesse 360° (C10-011) : à la première visite, le texte ne se réécrit pas quand la police arrive après l'affichage.
describe("police du site", () => {
  const layout = readFileSync("src/app/layout.tsx", "utf8");
  const polices = readFileSync("src/app/polices.ts", "utf8");
  const appels = polices.match(/localFont\(\{[\s\S]*?\n\}\)/g) ?? [];
  it("ne remplace jamais une police déjà affichée", () => {
    expect(appels).toHaveLength(7);
    for (const a of appels) expect(a).toContain('display: "optional"');
  });
  it("les lettres latines arrivent en avance, avec leur police de secours aux mêmes proportions ; les autres à la demande", () => {
    expect(appels[0]).toContain("inter-latin.woff2");
    expect(appels[0]).not.toContain("preload");
    expect(polices).toMatch(/vietnamien\]\.map[^;]*'"Inter Secours"',?\s*\]\.join/);
    expect(readFileSync("src/app/polices.css", "utf8")).toMatch(
      /"Inter Secours"; src: local\("Arial"\);[^}]*size-adjust: 107\.12%/,
    );
    for (const a of appels.slice(1)) expect(a).toMatch(/preload: false,/);
    for (const a of appels) expect(a).toContain("unicode-range");
  });
  it("garde toute la liste des polices de secours : `--font-inter` sur <html>, jamais la classe d'une police", () => {
    expect(layout).toMatch(/<html[^>]*style=\{police\}/);
    expect(layout + polices).not.toMatch(/\.className/);
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/--font-sans: var\(--font-inter\), "Inter", "Inter Android",[^;]*sans-serif;/);
    expect(css.match(/@font-face \{ font-family: "Inter Android";[^}]*size-adjust/g)).toHaveLength(2);
  });
  it("la police téléchargée à la première visite reste légère, et n'a que les graisses utilisées (C10-153)", () => {
    expect(statSync("src/app/polices/inter-latin.woff2").size).toBeLessThan(34 * 1024);
    expect(appels[0]).toContain('weight: "400 800"');
    const fautifs: string[] = [];
    for (const f of readdirSync("src", { recursive: true }) as string[]) {
      if (!/\.(tsx|css)$/.test(f)) continue;
      // Classes de Tailwind hors des graisses 400 à 800 : la police les dessinerait en 400 ou en 800.
      if (/(?<![\w-])font-(thin|extralight|light|black)(?![\w-])/.test(readFileSync(`src/${f}`, "utf8")))
        fautifs.push(f);
    }
    expect(fautifs).toEqual([]);
  });
});
