/**
 * Tour 39 (C13-110, C13-111) : « constructor » ou « toString » écrits dans un fichier, un formulaire ou une adresse sont
 * des mots comme les autres. Chercher un mot reçu avec `in` ou `TABLE[mot]` les trouvait dans tout objet JavaScript.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseStatement } from "@/lib/bank/statement";
import { validRestaurantStyle } from "@/lib/etablissement/style";
import { isMeasureUnit } from "@/lib/finance/stock";
import { connu, valeurDe } from "@/lib/format/dictionnaire";
import { readMarkupTable, unescapeMarkup } from "@/lib/imports/haccp-history";
import { parsePartnerBookingsCsv } from "@/lib/imports/partner-bookings-csv";
import { normalizeUnit } from "@/lib/imports/recipe-file";
import { parseSalesCsv } from "@/lib/imports/sales-csv";
import { parseChannel, parseSalesCsvV2 } from "@/lib/imports/sales-csv-v2";
import { suggestMapping } from "@/lib/imports/sales-mapping";
import { parseContractKind } from "@/lib/imports/setup-files";
import { cleanOpenDocumentXml as cleanOpenDocumentXmlSteps } from "@/lib/pdf-engine/external-links";
import { productIllustration } from "@/lib/purchasing/product-images";
import { guessRecipeCategoryKey } from "@/lib/recipes/categories";
import { parseReviewsCsv } from "@/lib/reputation/rules";
import { legalFormLabel } from "@/lib/structure/company-facts";
import { staffByHour } from "@/lib/team/planning";
import { isPosterFont } from "@/lib/typo/rules";
import { dUneTraite } from "../aides/d-une-traite";

const cleanOpenDocumentXml = (texte: string) => dUneTraite(cleanOpenDocumentXmlSteps(texte));

const MOTS = ["constructor", "__proto__", "toString", "valueOf", "hasOwnProperty"];
const TODAY = "2026-12-25";

/** Fichiers lisibles : chaque titre de colonne puis chaque case est remplacé par un mot réservé. */
const FICHIERS: Record<string, [string[][], (texte: string) => unknown]> = {
  "ventes, résumé du jour": [
    [
      ["date", "ca_ht", "ca_ttc", "couverts"],
      ["24/12/2026", "100", "110", "12"],
    ],
    (t) => parseSalesCsv(t, { today: TODAY }),
  ],
  "ventes, détail": [
    [
      ["date", "canal", "reference", "article", "quantite", "montant_ttc", "taux_tva"],
      ["24/12/2026", "sur place", "T1", "Pizza", "1", "11", "10"],
    ],
    (t) => parseSalesCsvV2(t, { today: TODAY }),
  ],
  réservations: [
    [
      ["plateforme", "reference", "date", "heure", "nom", "couverts", "statut"],
      ["thefork", "R1", "24/12/2026", "20:00", "Dupont", "2", "confirmee"],
    ],
    parsePartnerBookingsCsv,
  ],
  avis: [
    [
      ["date", "note", "texte", "auteur"],
      ["24/12/2026", "5", "Très bien", "Dupont"],
    ],
    (t) => parseReviewsCsv(t, "google", TODAY),
  ],
  "relevé bancaire": [
    [
      ["date", "libelle", "montant"],
      ["24/12/2026", "Achat", "-12,00"],
    ],
    (t) => parseStatement("releve.csv", t),
  ],
};

/** Le mot est lu comme du texte : ni erreur technique, ni morceau du langage dans le résultat. */
function lire(read: (texte: string) => unknown, texte: string): string | null {
  try {
    const seen = JSON.stringify(read(texte), (_k, v: unknown) => (typeof v === "function" ? "native code" : v));
    return seen?.includes("native code") ? "morceau du langage dans le résultat" : null;
  } catch (e) {
    return e instanceof TypeError ? e.message : null; // Un refus avec un message pour la personne est une bonne réponse.
  }
}

describe("mots réservés du langage dans ce que l'on reçoit", () => {
  for (const [nom, [lignes, read]] of Object.entries(FICHIERS))
    it(`fichier : ${nom}`, () => {
      const defauts: string[] = [];
      for (const mot of MOTS)
        lignes.forEach((ligne, i) =>
          ligne.forEach((_c, j) => {
            const copie = lignes.map((l) => [...l]);
            copie[i]![j] = mot;
            const defaut = lire(read, copie.map((l) => l.join(";")).join("\n"));
            if (defaut) defauts.push(`${mot}, ligne ${i + 1}, colonne ${j + 1} : ${defaut}`);
          }),
        );
      expect(defauts).toEqual([]);
    });

  it.each(MOTS)("« %s » n'est ni une unité, ni un canal, ni un modèle connus", (mot) => {
    expect(isMeasureUnit(mot)).toBe(false);
    expect(normalizeUnit(mot)).toBeNull();
    expect(() => parseChannel(mot)).toThrow(/canal inconnu/);
    expect(parseContractKind(mot)).toBeUndefined();
    expect(validRestaurantStyle(mot)).toBe(false);
    expect(isPosterFont(mot)).toBe(false);
    expect(legalFormLabel(mot)).toBeNull();
    expect(guessRecipeCategoryKey("Xyz", mot)).toBe("plats");
    expect(suggestMapping([mot]).columns).toEqual({});
    expect(productIllustration("Xyz", null, mot)).toBe(productIllustration("Xyz"));
    expect(unescapeMarkup(`a &${mot}; b`)).toBe(`a &${mot}; b`);
    expect(JSON.stringify(readMarkupTable(`<table><tr><td>&${mot};</td></tr></table>`))).not.toContain("native code");
  });

  it("une équipe appelée « constructor » est comptée comme les autres", () => {
    const [heure] = staffByHour(
      [{ team: "constructor", employeeId: "1", startTime: "10:00", endTime: "11:00" } as never],
      10,
      11,
    );
    expect(heure!.teams.constructor).toBe(1);
  });

  it.each(MOTS)("document : une adresse que l'on ne sait pas lire est retirée (« %s »)", (mot) => {
    const r = cleanOpenDocumentXml(`<draw:image xlink:href="&${mot};Pictures/a.png"/>`);
    expect(r.removed).toBe(1);
    expect(r.text).toContain('href=""');
  });

  it("les tables se lisent avec connu() ou valeurDe(), jamais avec « mot in TABLE »", () => {
    expect(connu({ a: 1 }, "a")).toBe(true);
    expect(valeurDe({ a: 1 }, "toString")).toBeUndefined();
    const fautes: string[] = [];
    const visiter = (dossier: string) => {
      for (const f of readdirSync(dossier, { withFileTypes: true })) {
        const chemin = join(dossier, f.name);
        if (f.isDirectory()) visiter(chemin);
        else if (/\.tsx?$/.test(f.name))
          readFileSync(chemin, "utf8")
            .split("\n")
            .forEach((l, i) => {
              if (/[\w)\]!] in [A-Z][A-Z0-9_]{2,}\b/.test(l) && !/\bfor \(|^\s*(\/\/|\*|\/\*)/.test(l))
                fautes.push(`${chemin}:${i + 1}`);
            });
      }
    };
    visiter("src");
    expect(fautes).toEqual([]);
  });
});
