import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { z, type ZodType } from "zod";

/**
 * Aucune validation de formulaire ne doit bloquer le serveur sur un texte démesuré (audit 360°, chantier 13, tour 97). Avec
 * Zod 4, un contrôle écrit après `.max(…)` est exécuté même quand le texte est trop long : toutes les validations de `src/lib`
 * reçoivent ici dans chaque champ un texte de 60 000 signes répétés.
 */
const { vues } = vi.hoisted(() => ({ vues: [] as { schema: unknown; ou: string }[] }));
vi.mock("server-only", () => ({}));
vi.mock("zod", async (original) => {
  const m = await original<typeof import("zod")>();
  const object = ((...args: Parameters<typeof m.z.object>) => {
    const schema = m.z.object(...args);
    const ligne = new Error().stack?.split("\n").find((l) => l.includes("/src/"));
    vues.push({ schema, ou: ligne?.replace(/.*\/(src\/[^)]*)\)?$/, "$1") ?? "essai" });
    return schema;
  }) as typeof m.z.object;
  return { ...m, z: { ...m.z, object } };
});

const N = 60_000;
const TEXTES = [
  `5${"\t ".repeat(N / 2)}x`,
  `${"1".repeat(N)}!`,
  `${"a".repeat(N)}!`,
  `${";·".repeat(N / 2)}!`,
  `a${"-".repeat(N)}!`,
];
const LIMITE_MS = 1000;

type Def = {
  type: string;
  shape: Record<string, unknown>;
  element: unknown;
  innerType: unknown;
  in: unknown;
  options: unknown[];
  entries: Record<string, unknown>;
  values: unknown[];
  valueType: unknown;
  coerce?: boolean;
};

/** Une valeur de la forme attendue par la validation, avec `texte` partout où un texte est possible. */
function rempli(schema: unknown, texte: string, niveau = 0): unknown {
  const d = (schema as { _zod?: { def: Def } })?._zod?.def;
  if (!d || niveau > 6) return texte;
  const dans = (s: unknown) => rempli(s, texte, niveau + 1);
  if (d.type === "object") return Object.fromEntries(Object.entries(d.shape).map(([k, v]) => [k, dans(v)]));
  if (d.type === "array") return [dans(d.element)];
  if (d.type === "record") return { a: dans(d.valueType) };
  if (d.type === "union") return dans(d.options[0]);
  if (d.type === "pipe") return dans(d.in);
  if (d.type === "enum") return Object.values(d.entries)[0];
  if (d.type === "literal") return d.values[0];
  if (d.type === "boolean") return true;
  if (d.type === "number" && !d.coerce) return 5;
  return d.innerType ? dans(d.innerType) : texte;
}

async function lentes(): Promise<string[]> {
  const trouvees = new Set<string>();
  for (const { schema, ou } of vues)
    for (const texte of TEXTES) {
      const valeur = rempli(schema, texte);
      const debut = performance.now();
      await (schema as ZodType).safeParseAsync(valeur).catch(() => null);
      if (performance.now() - debut > LIMITE_MS) trouvees.add(ou);
    }
  return [...trouvees];
}

describe("validations sur un texte démesuré", () => {
  it("la recherche trouve un contrôle lent écrit après la longueur maximale", async () => {
    const lent = (v: string) => {
      const fin = performance.now() + (v.length > 1000 ? LIMITE_MS + 100 : 0);
      while (performance.now() < fin);
      return true;
    };
    z.object({ note: z.string().max(20).refine(lent) });
    expect(await lentes()).toEqual(["essai"]);
    vues.length = 0;
  }, 30_000);

  it("aucune validation du code ne se bloque", async () => {
    const fichiers = readdirSync("src/lib", { withFileTypes: true, recursive: true })
      .filter((f) => f.isFile() && f.name.endsWith(".ts"))
      .map((f) => path.join(f.parentPath, f.name))
      .filter((f) => readFileSync(f, "utf8").includes('from "zod"'));
    for (const f of fichiers) await import(/* @vite-ignore */ path.resolve(f));
    expect(vues.length).toBeGreaterThan(200);
    expect(await lentes()).toEqual([]);
  }, 180_000);
});
