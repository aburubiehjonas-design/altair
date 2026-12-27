import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pluriel, pluralWords } from "@/lib/format/pluriel";
import { periodChips, periodInWords } from "@/lib/format/periode";

const css = readFileSync("src/app/globals.css", "utf8").toLowerCase();
const doc = readFileSync("DESIGN_SYSTEM.md", "utf8");

describe("design system (lot 3 UX)", () => {
  it("chaque couleur citée dans DESIGN_SYSTEM.md existe dans globals.css (UX-17)", () => {
    const hex = [...doc.matchAll(/#[0-9a-fA-F]{6}\b/g)].map((m) => m[0].toLowerCase());
    expect(hex.length).toBeGreaterThan(20);
    expect(hex.filter((h) => !css.includes(h))).toEqual([]);
  });

  it("chaque jeton de taille et de rayon cité existe (UX-18)", () => {
    for (const t of ["body", "lead", "h3", "h2", "h1", "display", "hero", "hero-lg"])
      expect(css).toContain(`--text-${t}:`);
    for (const r of ["btn", "tile", "panel", "card", "sheet"]) expect(css).toContain(`--radius-${r}:`);
  });
});

describe("pluriels (UX-20)", () => {
  it("0 et 1 au singulier, 2 et plus au pluriel, nombre affiché tel quel", () => {
    expect(pluriel(0, "alerte")).toBe("0 alerte");
    expect(pluriel(1, "shift validé")).toBe("1 shift validé");
    expect(pluriel(4, "shift validé")).toBe("4 shifts validés");
    expect(pluriel("1 234", "ligne")).toBe("1 234 lignes");
    expect(pluriel("1,5", "heure")).toBe("1,5 heure");
    expect(pluriel(3, "nouvel arrivant", "nouveaux arrivants")).toBe("3 nouveaux arrivants");
    expect(pluralWords("prix choisi")).toBe("prix choisis");
  });
});

describe("périodes des filtres (UX-23, UX-24)", () => {
  it("pastilles calculées depuis aujourd'hui", () => {
    expect(periodChips("2026-03-31").map((c) => [c.code, c.from, c.to])).toEqual([
      ["mois", "2026-03-01", "2026-03-31"],
      ["mois-dernier", "2026-02-01", "2026-02-28"],
      ["30-jours", "2026-03-02", "2026-03-31"],
      ["annee", "2026-01-01", "2026-03-31"],
    ]);
    expect(periodChips("2026-01-10")[1]).toMatchObject({ from: "2025-12-01", to: "2025-12-31" });
  });
  it("période en toutes lettres, sans ambiguïté jour/mois", () => {
    expect(periodInWords("2026-12-01", "2026-12-15")).toBe("du mar. 1er déc. au mar. 15 déc. 2026");
    expect(periodInWords("2026-12-01", "2026-12-01")).toBe("le mar. 1er déc. 2026");
    expect(periodInWords("2025-12-29", "2026-01-04")).toBe("du lun. 29 déc. 2025 au dim. 4 janv. 2026");
    expect(periodInWords("", "2026-01-04")).toBe("");
  });
});
