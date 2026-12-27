/** Audit 360°, chantier 10, C10-104 et C10-105 : aucune page ne paie un format de date dont elle ne se sert pas. */
import { readFileSync, readdirSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDiffere } from "@/lib/format/format-differe";

afterEach(() => vi.restoreAllMocks());

const fichiers = (dossier: string) =>
  readdirSync(dossier, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => `${dossier}/${f}`);

describe("format de date préparé au premier usage", () => {
  it("rien à la déclaration, une seule création ensuite, même texte qu'un format direct", () => {
    const options = { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" } as const;
    const instant = new Date("2026-12-31T23:30:00Z");
    const direct = new Intl.DateTimeFormat("fr-FR", options);
    const attendu = [direct.format(instant), direct.formatToParts(instant)];
    const creation = vi.spyOn(Intl, "DateTimeFormat");
    const f = formatDiffere("fr-FR", options);
    expect(creation).not.toHaveBeenCalled();
    expect([f.format(instant), f.formatToParts(instant)]).toEqual(attendu);
    expect(f.format(instant.getTime())).toBe(attendu[0]);
    expect(creation).toHaveBeenCalledTimes(1);
  });

  it("aucun fichier que le navigateur peut recevoir n'en crée un à son chargement", () => {
    const partages = [
      ...fichiers("src/lib").filter((f) => !/^src\/lib\/(services|pdf-engine)\//.test(f)),
      ...["src/components", "src/app"]
        .flatMap(fichiers)
        .filter((f) => readFileSync(f, "utf8").startsWith('"use client"')),
    ];
    expect(partages.length).toBeGreaterThan(500);
    const fautes = partages.filter((f) => /^(export )?const \w+[^=\n]*= *new Intl\./m.test(readFileSync(f, "utf8")));
    expect(fautes).toEqual([]);
  });

  it("la surveillance de minuit ne demande aucune date à l'ouverture de la page", () => {
    const code = readFileSync("src/components/shell/day-watch.tsx", "utf8");
    expect(code).toContain("affichee.current = Date.now();");
    expect(code).not.toContain("toLocale");
    expect(code.match(/JOUR\.format\(/g)).toHaveLength(2);
  });
});
