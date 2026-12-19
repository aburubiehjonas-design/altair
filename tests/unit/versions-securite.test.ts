import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Planchers de version de sécurité (audit cyber v0.610, CY-01).
 *
 * `pnpm audit` n'a pas signalé les failles Next.js du 15/12/2026 (sa base n'était pas à jour) :
 * ce test bloque la CI si une version installée descend sous le dernier correctif connu.
 * Quand un nouvel avis de sécurité sort pour l'un de ces paquets, relever le plancher ici.
 */
const PLANCHERS: Record<string, { min: string; avis: string }> = {
  // https://nextjs.org/blog/december-2026-security-release : 16.0.0 à 16.5.1 touchées, corrigé en 16.5.2.
  next: { min: "16.5.2", avis: "Next.js, avis de sécurité du 15/12/2026" },
};

const lock = readFileSync(path.join(process.cwd(), "pnpm-lock.yaml"), "utf8");

function versionsInstallees(paquet: string): string[] {
  const motif = new RegExp(`^  '?${paquet.replace("/", "\\/")}@(\\d+\\.\\d+\\.\\d+)[^:]*'?:`, "gm");
  return [...new Set([...lock.matchAll(motif)].map((m) => m[1]!))];
}

function compare(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa.at(i) ?? 0) - (pb.at(i) ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

describe("planchers de version de sécurité", () => {
  for (const [paquet, { min, avis }] of Object.entries(PLANCHERS)) {
    it(`${paquet} ≥ ${min} (${avis})`, () => {
      const versions = versionsInstallees(paquet);
      expect(versions.length).toBeGreaterThan(0);
      for (const v of versions) expect(compare(v, min), `${paquet}@${v} < ${min}`).toBeGreaterThanOrEqual(0);
    });
  }

  it("la comparaison détecte une version vulnérable", () => {
    expect(compare("16.4.6", "16.5.2")).toBeLessThan(0);
    expect(compare("16.5.3", "16.5.2")).toBeGreaterThan(0);
  });
});
