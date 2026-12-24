import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Tour 16 Achats et Finance (v0.875) : même garde que pour RH et Planning. Une action de formulaire non enveloppée affiche la
// page d'erreur et peut perdre la saisie quand le réseau coupe. Exception : le comptage d'inventaire a sa file hors ligne
// (`useOfflineQueue`, qui garde le comptage sur l'appareil) ; les lectures de fichiers ont leur enveloppe `…SansCoupure`.
const DOSSIERS = [
  "src/app/(app)/achats",
  "src/app/(app)/stocks",
  "src/app/(app)/fournisseurs",
  "src/app/(app)/menus",
  "src/app/(app)/maintenance",
  "src/app/(app)/finance",
  "src/app/(app)/banque",
  "src/components/purchasing",
];
const PERMIS = new Set(["sansCoupure", "guarded"]);

describe("Coupure de réseau : formulaires Achats, Stocks, Fournisseurs, Menus, Maintenance, Finance et Banque", () => {
  it("chaque formulaire garde la saisie si le réseau coupe", () => {
    const nus: string[] = [];
    for (const d of DOSSIERS)
      for (const f of readdirSync(d, { recursive: true, encoding: "utf8" })) {
        if (!f.endsWith(".tsx")) continue;
        const code = readFileSync(join(d, f), "utf8");
        for (const m of code.matchAll(/useActionState(?:<[^>]*>)?\(\s*(\w+)/g))
          if (!PERMIS.has(m[1]!) && !m[1]!.endsWith("SansCoupure")) nus.push(`${d}/${f} : ${m[1]}`);
      }
    expect(nus).toEqual([]);
  });

  it("chaque geste attendu directement a son message de coupure (C03-087)", () => {
    const nus: string[] = [];
    for (const d of DOSSIERS.slice(0, 4))
      for (const f of readdirSync(d, { recursive: true, encoding: "utf8" })) {
        if (!f.endsWith(".tsx")) continue;
        const code = readFileSync(join(d, f), "utf8");
        if (!/^["']use client["']/.test(code)) continue;
        // `return await` : action rendue à `sansCoupure` ; sinon l'attente porte son propre `.catch`.
        for (const m of code.matchAll(/(return )?await (\w+Action)\(/g))
          if (!m[1] && !/^[\s\S]{0,400}?\)\s*\.catch\(/.test(code.slice(m.index))) nus.push(`${d}/${f} : ${m[2]}`);
      }
    expect(nus).toEqual([]);
  });

  it("relire un fichier repart d'un aperçu neuf : les choix de l'ancien fichier ne s'appliquent pas (C03-085, C03-086)", () => {
    for (const f of [
      "src/app/(app)/fournisseurs/[id]/tarifs/price-import-form.tsx",
      "src/app/(app)/stocks/inventaires/importer/import-form.tsx",
    ])
      expect(readFileSync(f, "utf8"), f).toContain("key={reading}");
  });
});
