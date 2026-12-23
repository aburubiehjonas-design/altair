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
});
