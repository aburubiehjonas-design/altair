import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db/pool";
import { contient, contientMots, triRapide } from "@/lib/db/contient";
import { sansAccent } from "@/lib/format/sans-accent";

/** La même comparaison sans le tri rapide : c'est la règle, le tri ne doit jamais écarter une ligne qu'elle garde. */
const sansTri = (texte: string, motif: string) => {
  const AVEC =
    "ÀÁÂÃÄÅàáâãäåÇçÈÉÊËèéêëÌÍÎÏìíîïÑñÒÓÔÕÖòóôõöÙÚÛÜùúûüÝŸýÿŒÆ’‘ŁłĐđØøİıŞşȘșĞğĄąĆćĘęŃńŚśŹźŻżŠšŽžČčŘřĚěŮůȚțŢţĂăĀāŐőŰűŇň";
  const SANS =
    "aaaaaaaaaaaacceeeeeeeeiiiiiiiinnoooooooooouuuuuuuuyyyyœæ''llddooiissssggaacceennsszzzzsszzccrreeuuttttaaaaoouunn";
  const rares = "[\\u0300-\\u036f\\u01a0-\\u01b0\\u1e00-\\u1eff]";
  const t = sql`${texte}::text`;
  const entier = sql`case when ${t} ~ ${rares} then regexp_replace(normalize(${t}, NFD), '[\\u0300-\\u036f]', '', 'g') else ${t} end`;
  return sql`(case when octet_length(${t}) = char_length(${t}) then lower(${t}) else replace(replace(replace(lower(translate(${entier}, ${AVEC}, ${SANS})), 'œ', 'oe'), 'æ', 'ae'), 'ß', 'ss') end LIKE ${sansAccent(motif)})`;
};

describe("tri rapide avant la recherche sans accents (C10-161)", () => {
  it("répond comme la comparaison entière sur 6 000 textes et morceaux tirés au sort", async () => {
    const lettres = [..."aeosscikyzlb ÉéàœŒæÆßßsSoOaAeEçłŁıİ’'-(.%_\\7\u0301ễK\u212aωΣ中"];
    // Tirage répétable : un échec se rejoue à l'identique.
    let g = 20261229;
    const n = (max: number) => (g = (g * 48271) % 2147483647) % max;
    const mot = (long: number) => Array.from({ length: long }, () => lettres[n(lettres.length)]!).join("");
    const cas = Array.from({ length: 6000 }, () => {
      const texte = mot(2 + n(9));
      const plie = [...sansAccent(texte)];
      const debut = n(plie.length);
      // Deux fois sur trois, un morceau du texte lui-même : il doit être trouvé.
      const tape = n(3) ? plie.slice(debut, debut + 1 + n(4)).join("") : mot(1 + n(3));
      return [texte, `%${tape.replace(/[%_\\]/g, (x) => `\\${x}`)}%`] as const;
    });
    let trouves = 0;
    for (let i = 0; i < cas.length; i += 200) {
      const lot = cas.slice(i, i + 200);
      const r = await db.execute<{ x: (boolean | null)[]; y: (boolean | null)[] }>(
        sql`select array[${sql.join(
          lot.map(([t, m]) => contient(sql`${t}::text`, m)),
          sql`, `,
        )}] as x, array[${sql.join(
          lot.map(([t, m]) => sansTri(t, m)),
          sql`, `,
        )}] as y`,
      );
      lot.forEach(([t, m], k) => expect([t, m, r.rows[0]!.x[k]]).toEqual([t, m, r.rows[0]!.y[k]]));
      trouves += r.rows[0]!.x.filter(Boolean).length;
    }
    expect(trouves).toBeGreaterThan(2500);
    expect(trouves).toBeLessThan(5500);
  });

  it("deux ou trois lettres au début d'un mot : même réponse que sans tri, sur 3 000 textes", async () => {
    let g = 77;
    const n = (max: number) => (g = (g * 48271) % 2147483647) % max;
    const lettres = [..."aoesleéœŒæß ’'-(/.,_\u0301S"];
    const mot = (long: number) => Array.from({ length: long }, () => lettres[n(lettres.length)]!).join("");
    const cas = Array.from(
      { length: 3000 },
      () => [mot(3 + n(8)), ["sel", "oe", "ae", "ss", "es", "éa"][n(6)]!] as const,
    );
    let trouves = 0;
    for (let i = 0; i < cas.length; i += 200) {
      const lot = cas.slice(i, i + 200);
      const plie = (t: string) => ` ${sansAccent(t).replace(/['\-(/.,_]/g, " ")}`;
      const r = await db.execute<{ x: boolean[] }>(
        sql`select array[${sql.join(
          lot.map(([t, m]) => contientMots([sql`${t}::text`], m)!),
          sql`, `,
        )}] as x`,
      );
      lot.forEach(([t, m], k) =>
        expect([t, m, r.rows[0]!.x[k]]).toEqual([t, m, plie(t).includes(` ${sansAccent(m)}`)]),
      );
      trouves += r.rows[0]!.x.filter(Boolean).length;
    }
    expect(trouves).toBeGreaterThan(100);
  });

  it("un texte absent reste absent, et un motif vide ne trie rien", async () => {
    const r = await db.execute(sql`select ${contient(sql`null::text`, "%creme%")} as x`);
    expect(r.rows[0]).toEqual({ x: null });
    expect(triRapide("%%")).toBeNull();
    expect(triRapide("%中%")).toBeNull();
  });
});
