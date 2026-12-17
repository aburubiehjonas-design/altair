import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Le migrateur Drizzle n'applique qu'une migration dont l'horodatage `when` dépasse celui de la dernière migration
 * déjà passée en base. Une migration renumérotée lors d'une intégration qui garde son horodatage d'origine est donc
 * ignorée SANS ERREUR en production (incident du 30/11/2026 : 0084 à 0088 jamais appliquées), alors qu'une base
 * de test neuve les applique toutes.
 */
describe("journal des migrations", () => {
  const entries = (
    JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as {
      entries: { idx: number; tag: string; when: number }[];
    }
  ).entries;

  it("numéros consécutifs", () => {
    entries.forEach((e, i) => expect(e.idx).toBe(i));
  });

  it("horodatages strictement croissants (sinon la migration est ignorée en production)", () => {
    let max = 0;
    const late: string[] = [];
    for (const e of entries) {
      if (e.when <= max) late.push(e.tag);
      max = Math.max(max, e.when);
    }
    expect(late).toEqual([]);
  });
});
