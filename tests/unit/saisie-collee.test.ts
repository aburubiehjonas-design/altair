import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { signInputSchema } from "@/lib/services/team/signatures-signataire";

const fichiers = (d: string): string[] =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? fichiers(join(d, e.name)) : e.name.endsWith(".ts") ? [join(d, e.name)] : [],
  );

/** Audit 360°, chantier 11, tours 101 à 103 : ce qu'une personne colle ou tape naturellement ne se perd pas. */
describe("saisie collée ou tapée en groupes", () => {
  it("le code de signature se colle avec une espace ou un tiret (C11-143)", () => {
    const lu = (code: string) => signInputSchema.safeParse({ code, typedName: "Léa Martin", consent: true });
    for (const c of ["123456", " 123 456 ", "123-456", "123\u00a0456"]) expect(lu(c).data?.code).toBe("123456");
    expect(lu("12345").success).toBe(false);
    expect(lu("abc 456").success).toBe(false);
    // La case ne coupe pas ce qui est collé et l'accepte avant l'envoi.
    const ecran = readFileSync("src/app/signer/signer-flow.tsx", "utf8");
    const motif = /id="sg-code"[\s\S]*?pattern="([^"]+)"\s*maxLength=\{(\d+)\}/.exec(ecran)!;
    expect(Number(motif[2])).toBeGreaterThanOrEqual(9);
    for (const c of ["123456", "123 456", "123-456 "]) expect(new RegExp(`^(?:${motif[1]})$`, "v").test(c)).toBe(true);
  });

  it("chaque code postal enregistré est rangé (C11-142)", () => {
    const oublis = fichiers("src/lib/services").flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/^\s+postalCode: (?:z\b|opt\w*\()[\s\S]*?,\n(?=\s+\w+:|\s*\})/gm)]
        .filter((m) => !m[0].includes("codePostalSerre"))
        .map((m) => `${f} : ${m[0].trim().slice(0, 60)}`),
    );
    // Proposition lue dans l'annuaire public : le zéro de tête y est déjà remis, sans espace.
    expect(oublis.filter((o) => !o.includes("setup-autofill"))).toEqual([]);
  });

  it("une catégorie refusée garde le nom tapé (C11-145)", () => {
    const s = readFileSync("src/app/(app)/menus/categories/category-editor.tsx", "utf8");
    expect(s).toMatch(/s\.status === "success"\) setName\(""\)/);
    expect(s.match(/setName\(""\)/g)).toHaveLength(1);
  });
});
