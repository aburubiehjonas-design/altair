import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * C01-058 : dans un champ de `.select({…})` sur une seule table, Drizzle écrit `${E.id}` « id » tout court. Une sous-requête
 * le prend alors pour sa propre colonne et le compte est faux sans erreur. Il faut écrire "equipment"."id" en entier.
 */
const DIR = "src/lib/services/haccp";
function correlations(code: string): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/\.(?:select|selectDistinct)\(\{/g)) {
    let i = m.index + m[0].length;
    for (let depth = 1; depth && i < code.length; i++) depth += code[i] === "{" ? 1 : code[i] === "}" ? -1 : 0;
    const fields = code.slice(m.index, i);
    const query = code.slice(i).split(";")[0]!;
    const table = /^\)\s*\.from\((\w+)\)/.exec(query)?.[1];
    if (!table || /\.(inner|left|right|full)Join\(/.test(query)) continue;
    for (const s of fields.matchAll(/\(\s*select\b[^`]*/gi)) if (s[0].includes(`\${${table}.`)) out.push(s[0]);
  }
  return out;
}

describe("sous-requêtes HACCP", () => {
  it("reconnaît le piège", () => {
    expect(correlations("db.select({ n: sql`(select 1 from r where r.e = ${E.id})` }).from(E);")).toHaveLength(1);
    expect(correlations('db.select({ n: sql`(select 1 from r where r.e = "e"."id")` }).from(E);')).toHaveLength(0);
  });
  it.each(readdirSync(DIR).filter((f) => f.endsWith(".ts")))("%s", (f) => {
    expect(correlations(readFileSync(`${DIR}/${f}`, "utf8"))).toEqual([]);
  });
});
