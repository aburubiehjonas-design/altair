import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { plainFigure } from "@/lib/help/figure-terms";
import { textForFigure } from "@/lib/help/figure-texts";

/** Audit 360°, Aide, tour 16 : 92 des 108 chiffres affichés n'avaient que leur formule, sans phrase simple. */
const fichiers = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? fichiers(join(dir, d.name)) : d.name.endsWith(".ts") ? [join(dir, d.name)] : [],
  );

/** Lignes de tableau dont le titre de colonne suffit, ou repères techniques. */
const SANS_PHRASE = new Set([
  "CA HT sans heure de vente",
  "Couverture horaire",
  "Couverture produits",
  "Dont alimentaire",
  "Dont boissons",
  "Encaissé",
  "Heures réelles",
  "Heures travaillées",
  "Produits",
  "Lignes avec mode de paiement",
  "Lignes négatives (annulations, remboursements)",
  "Prévu sur les jours réalisés",
  "TTC",
  "Ventes par canal",
  "Ventes par catégorie",
  "Ventes par famille",
  "Ventes par heure",
  "Ventes par serveur",
  "Ventes par service",
  "Ventes par famille — couverture",
  "Ventes par serveur — couverture",
  "Évolution",
]);

describe("chiffres expliqués en clair", () => {
  it("chaque chiffre de Finance a une phrase simple sous sa formule", () => {
    const labels = new Set<string>();
    for (const f of fichiers("src/lib/finance")) {
      const t = readFileSync(f, "utf8");
      for (const m of t.matchAll(/label:\s*"([^"]+)"/g)) {
        const autour = t.slice(Math.max(0, m.index - 400), m.index + 500);
        if (/\bformula\b/.test(autour) && /\bkey\b/.test(autour)) labels.add(m[1]!);
      }
    }
    // Aides du type `fig("cle", "Libellé", …)`.
    for (const f of fichiers("src/lib/finance"))
      for (const m of readFileSync(f, "utf8").matchAll(/\w+\(\s*"[a-z_0-9.]+",\s*"([A-ZÉÀÊ][^"]+)",/g))
        labels.add(m[1]!);
    expect(labels.size).toBeGreaterThan(50);
    expect([...labels].filter((l) => !SANS_PHRASE.has(l) && !plainFigure(l))).toEqual([]);
  });
  it("tour 64 : les chiffres des autres modules aussi", () => {
    const appel = /(?:igure|fig|count|money|pct)\w*\(\s*["`][a-z_0-9.${}]+["`],\s*(?:"([A-ZÉÀÊ][^"]+)"|`([^`]+)`),/gi;
    // IA.LTAIR écrit déjà une phrase entière autour de ses chiffres.
    const labels = fichiers("src/lib/services")
      .filter((f) => !f.includes("ialtair"))
      .flatMap((f) => [...readFileSync(f, "utf8").matchAll(appel)])
      .map((m) => (m[1] ?? m[2]!).replace(/\$\{[^}]*\}/g, "2026"));
    expect(labels.length).toBeGreaterThan(50);
    expect([...new Set(labels)].filter((l) => !SANS_PHRASE.has(l) && !plainFigure(l))).toEqual([]);
  });
  it("le cas précis passe avant le cas général", () => {
    expect(textForFigure("Masse salariale / CA (planning)")).toMatch(/planning/);
    expect(textForFigure("Masse salariale")).toMatch(/toute l'équipe/);
    expect(textForFigure("Taux de marge brute estimé")).toMatch(/Sur 100 €/);
    expect(textForFigure("Achats boissons HT")).toMatch(/boissons/);
    expect(plainFigure("Seuil de rentabilité (CA HT)")).toBeTruthy();
    expect(plainFigure("Chiffre inconnu")).toBeNull();
  });
  it("la phrase dit bien ce que le chiffre calcule (tour 32)", () => {
    // Un ticket « par couvert » est la dépense d'une personne, pas d'une addition.
    expect(textForFigure("Ticket moyen TTC par couvert")).toMatch(/une personne/);
    expect(textForFigure("Ticket moyen TTC")).toMatch(/une addition/);
    // Le point le plus bas est un montant, pas une date.
    expect(textForFigure("Point le plus bas")).toMatch(/^Ce qu'il devrait rester/);
    // TVA à payer (collectée moins déductible) : pas seulement la TVA des clients.
    expect(textForFigure("TVA estimée au 24/01/2027")).toMatch(/mettre de côté/);
    expect(textForFigure("TVA collectée (estimation de gestion)")).toMatch(/payée par vos clients/);
    // Montants limités à la période choisie, quelle que soit sa durée.
    for (const l of ["Fournisseurs à payer sous 7 j", "Factures fournisseurs à payer", "Clients à encaisser sous 90 j"])
      expect(textForFigure(l)).toMatch(/période affichée/);
    expect(textForFigure("Reste à payer fournisseurs (Pennylane)")).toMatch(/encore/);
    expect(textForFigure("Solde prévu dans 90 jours")).toMatch(/prévision/);
    // Une note de période n'est pas la note de tous les avis.
    expect(textForFigure("Note moyenne du mois (sur 5)")).toMatch(/ces jours seulement/);
    expect(textForFigure("Note moyenne, tous sites (sur 5)")).toMatch(/tous vos avis/);
    // Les salaires comptés peuvent être une estimation ; les bulletins, non.
    expect(textForFigure("Salaires et cotisations (charges)")).toMatch(/estimation/);
    expect(textForFigure("Paie déclarée (bulletins)")).toMatch(/vrais bulletins/);
  });
  it("phrases courtes, sans mot technique", () => {
    const src = readFileSync("src/lib/help/figure-texts.ts", "utf8");
    const phrases = [...src.matchAll(/^\s+(?:\[\/.*\/i, )?"([^"]+)"[,\]]/gm)].map((m) => m[1]!);
    expect(phrases.length).toBeGreaterThan(80);
    expect(phrases.filter((p) => p.length > 170 || /(^|\s)ratio|prorat|HT\b|TTC|agrég/i.test(p))).toEqual([]);
  });
});
