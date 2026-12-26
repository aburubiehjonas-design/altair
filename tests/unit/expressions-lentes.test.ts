import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Aucune expression régulière du code ne doit bloquer le serveur sur un texte répétitif (audit 360°, chantier 13, tour 56).
 * Trois défauts graves de ce type sont arrivés en deux jours avec du code neuf (C13-139, C13-140, C13-149) : ils sont
 * cherchés ici à chaque passage. En cas d'échec, dans un groupe répété un texte ne doit correspondre qu'à UN seul choix, et
 * plusieurs `\s*` ne doivent pas se suivre : réunir les espaces et couper le texte avant de le lire.
 */
type Regle = { source: string; flags: string; ou: string; longueur?: number };
const LONGUEUR = 600;
/** Fichiers dont le code refuse ou coupe le texte AVANT de le lire : l'expression est essayée à cette longueur, pas au-delà. */
const COUPES: Record<string, number> = {
  "src/lib/format/nombre-saisi.ts": 60, // NOMBRE_MAX
  "src/lib/imports/sales-csv-v2-commun.ts": 60, // parseDateTime
  "src/lib/team/planning.ts": 30, // parseTypedHours
};
const LIMITE_MS = 60;
const ATTENTE_MS = 4000;

const fichiers = (dossier: string): string[] =>
  readdirSync(dossier, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile() && /\.tsx?$/.test(f.name))
    .map((f) => path.join(f.parentPath, f.name));

const repete = (source: string) => /[*+]|\{\d+,\d*\}/.test(source);

/** Expressions écrites telles quelles dans le code. */
function ecrites(liste: string[]): Regle[] {
  const out: Regle[] = [];
  for (const f of liste) {
    const texte = readFileSync(f, "utf8");
    const s = ts.createSourceFile(
      f,
      texte,
      ts.ScriptTarget.Latest,
      false,
      f.endsWith("x") ? ts.ScriptKind.TSX : undefined,
    );
    const voir = (n: ts.Node) => {
      if (ts.isRegularExpressionLiteral(n)) {
        const fin = n.text.lastIndexOf("/");
        const ligne = s.getLineAndCharacterOfPosition(n.pos).line + 1;
        out.push({ source: n.text.slice(1, fin), flags: n.text.slice(fin + 1), ou: `${f}:${ligne}` });
      }
      ts.forEachChild(n, voir);
    };
    voir(s);
  }
  return out;
}

/** Expressions assemblées (`new RegExp`) au chargement des fichiers : elles n'existent pas telles quelles dans le code. */
async function assemblees(liste: string[]): Promise<Regle[]> {
  const out: Regle[] = [];
  const Origine = globalThis.RegExp;
  let ou = "";
  globalThis.RegExp = new Proxy(Origine, {
    construct(cible, args) {
      const re = Reflect.construct(cible, args) as RegExp;
      out.push({ source: re.source, flags: re.flags, ou });
      return re;
    },
  });
  try {
    for (const f of liste) {
      ou = f;
      await import(/* @vite-ignore */ path.resolve(f));
    }
  } finally {
    globalThis.RegExp = Origine;
  }
  return out;
}

/** Lentes : au-delà de la limite, ou jamais terminées (le fil est alors arrêté et reprend à l'expression suivante). */
async function lentes(regles: Regle[]): Promise<string[]> {
  const trouvees: string[] = [];
  const dire = (r: Regle, combien: string, texte: string) =>
    trouvees.push(`${r.ou} (${combien}) : /${r.source.slice(0, 160)}/ sur ${JSON.stringify(texte.slice(0, 60))}`);
  let depart = 0;
  while (depart < regles.length) {
    const lot = regles.slice(depart).map((r) => ({ ...r, longueur: COUPES[r.ou.split(":")[0]!] ?? LONGUEUR }));
    depart += await new Promise<number>((suite, echec) => {
      const fil = new Worker(path.resolve("tests/aides/expressions-lentes.cjs"), {
        workerData: { regles: lot },
      });
      let en = { i: 0, texte: "" };
      const bloquee = () => {
        dire(lot[en.i]!, "ne finit pas", en.texte);
        void fil.terminate().then(() => suite(en.i + 1));
      };
      let garde = setTimeout(bloquee, 30_000);
      fil.on("error", echec);
      fil.on("message", (m: { i: number; texte: string; pire?: number; fini?: boolean }) => {
        clearTimeout(garde);
        if (m.fini) return suite(lot.length);
        garde = setTimeout(bloquee, ATTENTE_MS);
        en = m;
        if (m.pire !== undefined && m.pire > LIMITE_MS) dire(lot[m.i]!, `${Math.round(m.pire)} ms`, m.texte);
      });
    });
  }
  return trouvees;
}

const sansDouble = (regles: Regle[]) => [
  ...new Map(regles.filter((r) => repete(r.source)).map((r) => [`${r.source}/${r.flags}`, r])).values(),
];

describe("expressions régulières", () => {
  it("la recherche trouve les défauts déjà rencontrés, et laisse passer leurs corrections", async () => {
    const r = (re: RegExp): Regle => ({ source: re.source, flags: re.flags, ou: "essai" });
    const mauvaises = [
      /^(?: |paie|paye|payee?s?|pour)*$/,
      /(?:\t[\d.,\s]*)+$/,
      /^\s*(?:€|eur)?\s*(?:\/|(?:au|le)\s)?\s*(\d{1,6})?\s*([a-z]+)/i,
    ];
    expect(await lentes(mauvaises.map(r))).toHaveLength(mauvaises.length);
    expect(await lentes([/^(?: |paie|payee?s?|pour)*$/, /[\d.,\s]+$/, /^(?:€|eur)? ?([a-z]+)/i].map(r))).toEqual([]);
  }, 60_000);

  it("aucune du code ne se bloque sur un texte répétitif", async () => {
    const tous = fichiers("src");
    const avecAssemblage = tous.filter(
      (f) =>
        f.startsWith(path.join("src", "lib")) &&
        f.endsWith(".ts") &&
        (!f.includes("services") || f.includes(path.join("services", "steering"))) &&
        readFileSync(f, "utf8").includes("new RegExp"),
    );
    const regles = sansDouble([...ecrites(tous), ...(await assemblees(avecAssemblage))]);
    expect(regles.length).toBeGreaterThan(1500);
    const moitie = Math.ceil(regles.length / 2);
    const r = await Promise.all([lentes(regles.slice(0, moitie)), lentes(regles.slice(moitie))]);
    expect(r.flat()).toEqual([]);
  }, 180_000);
});
