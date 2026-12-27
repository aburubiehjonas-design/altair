import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { groupBy, pushTo } from "@/lib/cache/memo";
import { splitMoved } from "@/lib/pdf-engine/diff";
import { monthSummaries } from "@/lib/finance/sales-history";

/**
 * Ranger des lignes par clé en recopiant la liste à chaque ajout coûte le carré de sa longueur (audit 360°, chantier 13,
 * C13-225). Interdit là où un fichier reçu ou trois ans d'activité remplissent une seule clé.
 */
const DOSSIERS = ["pdf-engine", "finance", "imports", "purchasing", path.join("services", "purchasing")];
/** Une liste coupée aussitôt (`.slice(0, 200)`) reste courte : permise. */
const RECOPIE = /(\w+)\.set\([^;]*?\[\s*\.\.\.\(\1\.get\([^;]*?\) \?\? \[\]\),[^;]*?\]\s*,?\s*\)/;

describe("lignes rangées par clé", () => {
  it("aucune liste recopiée à chaque ajout", () => {
    const fautifs = DOSSIERS.flatMap((d) =>
      readdirSync(path.join("src/lib", d), { recursive: true, encoding: "utf8" })
        .filter((f) => f.endsWith(".ts"))
        .map((f) => path.join("src/lib", d, f))
        .filter((f) => RECOPIE.test(readFileSync(f, "utf8"))),
    );
    expect(fautifs).toEqual([]);
    expect(RECOPIE.test("m.set(k, [...(m.get(k) ?? []), v]);")).toBe(true);
  });

  it("l'ordre et les clés sont gardés", () => {
    const m = new Map<string, number[]>();
    for (const n of [3, 1, 4, 1, 5]) pushTo(m, n % 2 ? "impair" : "pair", n);
    expect([...m]).toEqual([
      ["impair", [3, 1, 1, 5]],
      ["pair", [4]],
    ]);
    expect(groupBy([3, 1, 4, 1, 5], (n) => (n % 2 ? "impair" : "pair"))).toEqual(m);
  });

  it("une page dont toutes les lignes sont pareilles se compare sans recopie, lignes déplacées dites à part", () => {
    const changed = Array.from({ length: 60 }, (_, i) => ({
      op: i % 2 ? ("add" as const) : ("del" as const),
      page: 1,
      text: "même ligne",
    }));
    const r = splitMoved([...changed, { op: "add", page: 1, text: "nouvelle" }], [{ a: 1, b: 1 }]);
    expect(r.moved).toHaveLength(30);
    expect(r.changed.map((d) => d.text)).toEqual(["nouvelle"]);
  });

  it("historique : les lignes d'un mois restent ensemble, du plus récent au plus ancien", () => {
    const row = (month: string, label: string) =>
      ({ month, kind: "product", label, fileName: `${month}.xlsx`, amountHt: "10", amountTtc: null }) as never;
    const months = monthSummaries([row("2026-04-01", "a"), row("2026-05-01", "b"), row("2026-04-01", "c")]).map(
      (m) => m.month,
    );
    expect(months).toEqual(["2026-05-01", "2026-04-01"]);
  });
});
