import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Règle de poids (audit vitesse, C10-071) : un écran ne télécharge pas la bibliothèque de validation zod (109 Ko avant
 * compression) parce qu'un fichier de règles qu'il lit contient aussi un contrôle de saisie. Le contrôle va dans un fichier
 * à part (`…-schema.ts`), lu par le serveur.
 *
 * Même chemin pour les modules du serveur (`node:…`) : l'application ne se construit pas, et seule la construction complète
 * le disait (tour 90 du chantier 13).
 */
const racine = path.resolve(__dirname, "../..");
const fichier = (depuis: string, nom: string) => {
  const base = nom.startsWith("@/")
    ? path.join(racine, "src", nom.slice(2))
    : nom.startsWith(".")
      ? path.join(path.dirname(depuis), nom)
      : null;
  if (!base) return nom === "zod" || nom.startsWith("node:") ? nom : null;
  return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((f) => existsSync(f)) ?? null;
};
const externe = (f: string) => f === "zod" || f.startsWith("node:");
const connus = new Map<string, string[]>();
/** Fichiers réellement embarqués avec celui-ci : ni les types, ni les chargements à la demande, ni les actions serveur. */
function lus(f: string): string[] {
  const deja = connus.get(f);
  if (deja) return deja;
  const code = externe(f) ? "" : readFileSync(f, "utf8");
  const out: string[] = [];
  if (!/^["']use server["']/m.test(code))
    for (const [, type, noms, nom] of code.matchAll(/^(?:import|export)\s+(type\s+)?([^;]*?)from\s+"([^"]+)"/gm)) {
      const liste = /^\{([^}]*)\}\s*$/.exec(noms!)?.[1];
      const quDesTypes = liste
        ?.split(",")
        .map((x) => x.trim())
        .filter(Boolean)
        .every((x) => x.startsWith("type "));
      const cible = type || quDesTypes ? null : fichier(f, nom!);
      if (cible) out.push(cible);
    }
  connus.set(f, out);
  return out;
}
function chemin(depart: string, voulu: (f: string) => boolean): string | null {
  const venu = new Map<string, string | null>([[depart, null]]);
  for (const f of venu.keys()) {
    if (voulu(f)) {
      const pas: string[] = [];
      for (let x: string | null = f; x; x = venu.get(x)!) pas.push(externe(x) ? x : path.relative(racine, x));
      return pas.reverse().join(" → ");
    }
    for (const x of lus(f)) if (!venu.has(x)) venu.set(x, f);
  }
  return null;
}
// Corrigés par le chantier Achats, dans sa propre livraison.
const AILLEURS = ["src/lib/structure/identifiers.ts", "src/lib/purchasing/product-vat.ts"];

const ecrans = readdirSync(path.join(racine, "src"), { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => path.join(racine, "src", f))
  .filter((f) => /^["']use client["']/m.test(readFileSync(f, "utf8")));

describe("poids des écrans", () => {
  it("aucun écran n'embarque zod par un fichier de règles", () => {
    expect(ecrans.length).toBeGreaterThan(300);
    const fautifs = ecrans
      .map((e) => chemin(e, (f) => f === "zod"))
      .filter((c) => c !== null && !AILLEURS.some((a) => c.includes(`${a} → zod`)));
    expect(fautifs).toEqual([]);
  });

  it("aucun écran n'embarque un module du serveur", () => {
    expect(ecrans.map((e) => chemin(e, (f) => f.startsWith("node:"))).filter((c) => c !== null)).toEqual([]);
  });
});
