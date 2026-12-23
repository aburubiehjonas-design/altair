import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Input } from "@/components/ui/primitives";
import { aRefermer, decalage } from "@/lib/web/volets-flottants";
import { MOIS, anneesProposees, moisChoisi } from "@/lib/format/mois-saisi";

/** Audit 360°, chantier 11 : ce qui marche dans Chrome doit marcher dans Safari et Firefox. */
const tsx = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => ({ f, code: readFileSync(join("src", f), "utf8") }));

describe("mois choisi par deux listes (Firefox, Safari sur ordinateur)", () => {
  it("donne « AAAA-MM » seulement quand les deux listes sont remplies", () => {
    expect(MOIS).toHaveLength(12);
    expect(moisChoisi("2026", "12")).toBe("2026-12");
    expect(moisChoisi("2026", "")).toBe("");
    expect(moisChoisi("", "03")).toBe("");
    expect(moisChoisi("", "")).toBe("");
  });

  it("propose les années utiles, valeur déjà enregistrée et bornes comprises", () => {
    expect(anneesProposees("", "", "", 2026)[0]).toBe("2028");
    expect(anneesProposees("", "", "", 2026).at(-1)).toBe("2016");
    expect(anneesProposees("2009-05", "", "", 2026).at(-1)).toBe("2009");
    expect(anneesProposees("2026-12", "", "2026-12", 2026)[0]).toBe("2026");
    expect(anneesProposees("2025-01", "2025-01", "2026-12", 2026)).toEqual(["2026", "2025"]);
  });

  it("garde le champ de l'appareil au premier affichage", () => {
    const html = renderToStaticMarkup(
      createElement(Input, { type: "month", name: "mois", id: "m", defaultValue: "2026-12", className: "w-40" }),
    );
    expect(html).toMatch(/^<input[^>]*type="month"/);
    expect(html).toContain('name="mois"');
    expect(html).toContain('value="2026-12"');
    expect(html).toContain("w-40");
  });

  it("aucun champ « mois » écrit sans la solution de secours", () => {
    const nus = tsx
      .filter(({ f }) => !f.endsWith("ui/month-input.tsx"))
      .filter(({ code }) => /<input\b(?:(?!\/>)[\s\S])*?type="(?:month|week)"/.test(code))
      .map(({ f }) => f);
    expect(nus).toEqual([]);
  });
});

describe("Safari", () => {
  it("aucune ligne de tableau ne sert de cadre : « relative » y est ignoré et le lien couvre toute la page", () => {
    const lignes = tsx.filter(({ code }) => /<tr\b(?:=>|[^>])*?\brelative\b/.test(code)).map(({ f }) => f);
    expect(lignes).toEqual([]);
  });
});

describe("petits volets flottants", () => {
  const volet = (position: string, dedans: unknown[] = []) => ({
    open: true,
    children: [
      { tagName: "SUMMARY", position: "static" },
      { tagName: "FORM", position },
    ] as unknown as HTMLCollection,
    contains: (n: Node | null) => dedans.includes(n),
  });
  const position = (e: Element) => (e as unknown as { position: string }).position;

  it("se referment quand on touche ailleurs ou à Échap ; un repli ordinaire reste ouvert", () => {
    const cible = {} as Node;
    const utilise = volet("absolute", [cible]);
    const autre = volet("absolute");
    const repli = volet("static");
    expect(aRefermer([utilise, autre, repli], cible, position)).toEqual([autre]);
    expect(aRefermer([utilise, autre, repli], null, position)).toEqual([utilise, autre]);
  });

  it("reviennent dans l'écran quand ils s'ouvrent près d'un bord", () => {
    expect(decalage(100, 300, 390)).toBe(0);
    expect(decalage(-69, 170, 390)).toBe(77);
    expect(decalage(150, 461, 390)).toBe(-79);
    // Plus large que l'écran : le bord gauche reste visible.
    expect(decalage(20, 500, 390)).toBe(-12);
  });
});
