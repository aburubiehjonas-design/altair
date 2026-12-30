import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { AIDE_LANGUE, LANGUES_AIDE, MOTS, langueAide } from "@/lib/help/mots-langues";
import { CLOCK_KIND_LABEL } from "@/lib/team/clock";
import { absenceLabel } from "@/lib/team/planning";

describe("les mots de l'appli dans sept langues (tour 224)", () => {
  it("chaque mot et chaque consigne existent dans chaque langue, dans la bonne écriture", () => {
    const ecriture: Record<string, RegExp> = {
      ar: /^\P{Script=Latin}+$/u,
      zh: /\p{Script=Han}/u,
      bn: /\p{Script=Bengali}/u,
      ta: /\p{Script=Tamil}/u,
    };
    for (const [l] of LANGUES_AIDE) {
      for (const m of MOTS) {
        expect(m[l].trim(), `${m.fr} ${l}`).not.toBe("");
        if (ecriture[l]) expect(m[l], `${m.fr} ${l}`).toMatch(ecriture[l]);
      }
      expect(AIDE_LANGUE[l].texte).toContain("altair.paris");
    }
    expect(new Set(MOTS.map((m) => m.fr)).size).toBe(MOTS.length);
  });
  it("les mots français sont ceux de l'écran", () => {
    const mots = new Set(MOTS.map((m) => m.fr));
    const onglets = [...readFileSync("src/app/mon-planning/tabs.tsx", "utf8").matchAll(/label: "([^"]+)"/g)];
    expect(onglets.length).toBeGreaterThan(4);
    for (const mot of [...onglets.map((x) => x[1]!), ...Object.values(CLOCK_KIND_LABEL)]) expect(mots).toContain(mot);
    for (const k of ["conge_paye", "repos_hebdo"]) expect(mots).toContain(absenceLabel(k));
    expect(readFileSync("src/app/mon-planning/layout.tsx", "utf8")).toContain(">Déconnexion<");
  });
  it("une langue inconnue dans l'adresse ne montre rien", () => {
    expect(langueAide("bn")).toBe("bn");
    for (const v of ["fr", "toString", ["en"], undefined]) expect(langueAide(v)).toBeNull();
  });
});

/**
 * Chrome remplace chaque morceau de texte par une balise : dans une ligne « flex », « zone de », « 100 » et « m » devenaient
 * trois colonnes. Un texte coupé par une valeur s'y écrit donc dans un seul <span>.
 */
describe("page traduite : pas de phrase coupée en colonnes (tour 224)", () => {
  const fichiers = (d: string): string[] =>
    statSync(d).isFile() ? [d] : readdirSync(d).flatMap((f) => fichiers(`${d}/${f}`));
  const coupees = (f: string) => {
    const src = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const out: string[] = [];
    const visite = (n: ts.Node) => {
      if (ts.isJsxElement(n)) {
        const classe = n.openingElement.attributes.properties.find((a) => a.name?.getText() === "className")?.getText();
        if (classe && /(^|["'`\s:])(inline-)?(flex|grid)["'`\s]|buttonClass/.test(classe)) {
          let suite = 0;
          for (const k of n.children) {
            if (ts.isJsxText(k) && !k.getText().trim()) continue;
            const texte =
              ts.isJsxText(k) || (ts.isJsxExpression(k) && !!k.expression && !/<[A-Za-z]/.test(k.getText()));
            suite = texte ? suite + 1 : 0;
            if (suite === 2) out.push(`${f}:${src.getLineAndCharacterOfPosition(k.getStart()).line + 1}`);
          }
        }
      }
      ts.forEachChild(n, visite);
    };
    visite(src);
    return out;
  };
  it("dans tous les écrans de Mon espace", () => {
    const vus = [
      "src/app/mon-planning",
      "src/app/(app)/moi",
      "src/components/team/my-space",
      "src/components/help",
      "src/components/notifications",
    ].flatMap(fichiers);
    expect(vus.length).toBeGreaterThan(40);
    expect(vus.filter((f) => f.endsWith(".tsx")).flatMap(coupees)).toEqual([]);
  });
});
