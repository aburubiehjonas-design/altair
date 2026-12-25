import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Audit 360°, chantier 11, tour 48 (C11-089) : un `ActionForm reset` vide ses champs après l'enregistrement, sauf ceux qu'un
 * composant garde dans un `useState`. Ce composant doit donc écouter la remise à zéro, sinon l'ajout suivant repart avec
 * l'ancienne saisie.
 */
const fichiers = (d: string): string[] =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? fichiers(join(d, e.name)) : e.name.endsWith(".tsx") ? [join(d, e.name)] : [],
  );
const sources = fichiers("src").map((f) => [f, readFileSync(f, "utf8")] as const);

/** Composants qui gardent un texte tapé et n'écoutent pas la remise à zéro. */
function gardent(src: string): string[] {
  return src
    .split(/\n(?=(?:export )?(?:default )?(?:async )?function )/)
    .filter(
      (b) =>
        b.includes("useState") &&
        /<(?:\w*Input|input|Textarea|textarea)\b/.test(b) &&
        /\bvalue=\{(?!undefined)/.test(b) &&
        b.includes("onChange") &&
        !b.includes('addEventListener("reset"'),
    )
    .flatMap((b) => /function ([A-Z]\w+)\(/.exec(b)?.[1] ?? []);
}

describe("formulaire d'ajout vidé après l'enregistrement", () => {
  it("aucun champ ne garde l'ancienne saisie", () => {
    const noms = new Set(sources.flatMap(([, s]) => gardent(s)));
    const oublis: string[] = [];
    let vus = 0;
    for (const [f, s] of sources)
      for (const m of s.matchAll(/<ActionForm\b/g)) {
        const bloc = s.slice(m.index, s.indexOf("</ActionForm>", m.index));
        const tete = bloc.split(/(?<!=)>/)[0] ?? "";
        if (bloc.lastIndexOf("<ActionForm") > 0 || !/\sreset(?=\s|$)/.test(tete)) continue;
        vus++;
        for (const x of bloc.matchAll(/<([A-Z]\w+)/g)) if (noms.has(x[1] ?? "")) oublis.push(`${f} : ${x[1]}`);
      }
    expect(vus).toBeGreaterThan(40);
    expect(oublis).toEqual([]);
  });

  it("reconnaît un composant qui oublie la remise à zéro", () => {
    const src = readFileSync("src/app/(app)/stocks/produits/[id]/offer-fields.tsx", "utf8");
    expect(gardent(src)).toEqual([]);
    expect(gardent(src.replace('addEventListener("reset"', "ailleurs("))).toEqual(["OfferFields"]);
  });
});
