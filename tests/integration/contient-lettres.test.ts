import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db/pool";
import { contient, contientCode, contientMots } from "@/lib/db/contient";

describe("recherche en base : lettres d'Europe de l'Est, turques et allemandes", () => {
  it.each([
    ["Łukasz Małek", "lukasz malek"],
    ["Łukasz Małek", "Łukasz Małek"],
    ["Yiğit Işık", "yigit isik"],
    ["Đorđe Weiß", "dorde weiss"],
    ["Crème brûlée", "creme"],
    // Accent à part de sa lettre (fichier préparé sur un Mac), puis lettres vietnamiennes (C08-243).
    ["He\u0301le\u0300ne Che\u0301ron", "helene cheron"],
    ["Nguyễn Đức Trường", "nguyen duc truong"],
  ])("%s est trouvé avec « %s »", async (nom, tape) => {
    const r = await db.execute(sql`SELECT ${contient(sql`${nom}::text`, `%${tape}%`)} AS ok`);
    expect(r.rows[0]).toEqual({ ok: true });
  });
});

describe("numéros de ticket : même réponse que la recherche sans accents, en plus rapide", () => {
  it.each([
    ["B12-0045", "b12", true],
    ["Été-7", "ete", true],
    ["TABLE-7", "été", false],
    ["Œ-3", "oe-3", true],
    ["100%", "100\\%", true],
    ["1000", "100\\%", false],
  ])("%s avec « %s »", async (ref, tape, attendu) => {
    const r = await db.execute(
      sql`SELECT ${contientCode(sql`${ref}::text`, `%${tape}%`)} AS vite, ${contient(sql`${ref}::text`, `%${tape}%`)} AS sur`,
    );
    expect(r.rows[0]).toEqual({ vite: attendu, sur: attendu });
  });
});

describe("deux ou trois lettres : au début d'un mot seulement (contre-audit CA08-02)", () => {
  it.each([
    ["Lave-vaisselle", "sel", false],
    ["Bretzel au sel fin", "sel", true],
    ["Fleur de Sel", "sel", true],
    ["Pain (sel réduit)", "sel", true],
    ["Crème d'Été", "éte", true],
    ["Lave-vaisselle", "vai", true],
    ["Lave-vaisselle", "vaisselle", true],
    ["Lave-vaisselle", "aisse", true],
    ["Vin rouge", "vi ro", true],
  ])("« %s » avec « %s » : %s", async (nom, tape, attendu) => {
    const r = await db.execute(sql`SELECT ${contientMots([sql`${nom}::text`], tape)} AS ok`);
    expect(r.rows[0]).toEqual({ ok: attendu });
  });
});
