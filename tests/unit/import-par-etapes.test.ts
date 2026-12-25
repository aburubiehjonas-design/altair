import { describe, expect, it } from "vitest";
import { dUnTrait, LIGNES_PAR_ETAPE, parEtapes, type Etapes } from "@/lib/imports/par-etapes";
import { etapesSalesImport, parseSalesImport } from "@/lib/imports/sales-format";
import { etapesHaccpHistory, parseHaccpHistory } from "@/lib/imports/haccp-history";

/** Un gros fichier lu d'un trait figeait les pages de tout le monde, jusqu'à 1,4 s pour 48 000 ventes (C12-127). */
const LIGNES = 2_000;
const jour = (i: number) => `2026-11-${String(1 + (i % 28)).padStart(2, "0")}`;
const simple = [
  "date;reference;categorie;montant_ttc;taux_tva;mode_paiement",
  ...Array.from({ length: LIGNES }, (_, i) => `${jour(i)};T-${i};Plats;${1 + (i % 60)},50;10;CB`),
].join("\n");
const enrichi = [
  "type_ligne;date;reference;produit;quantite;montant_ttc;taux_tva;heure",
  ...Array.from(
    { length: LIGNES },
    (_, i) => `article;${jour(i)};T-${i};Plat ${i % 90};1;${1 + (i % 60)},50;${i === 700 ? "abc" : "10"};12:30`,
  ),
].join("\n");
const nettoyages = [
  {
    name: "Nettoyage",
    rows: [
      ["Date", "Zone", "Tâche", "Fait par"],
      ...Array.from({ length: LIGNES }, (_, i) => [
        `${jour(i).split("-").reverse().join("/")} 10:0${i % 10}`,
        "Cuisine",
        `Sol ${i}`,
        "Équipe",
      ]),
    ],
  },
];
const MAINTENANT = { day: "2026-12-25", time: "12:00" };

/** Nombre de pauses proposées pendant la lecture. */
function pauses<T>(lecture: Etapes<T>) {
  let n = 0;
  while (!lecture.next().done) n++;
  return n;
}

describe("longs fichiers lus en étapes", () => {
  const lectures: [string, () => Etapes<unknown>, () => unknown][] = [
    ["ventes simples", () => etapesSalesImport(simple), () => parseSalesImport(simple)],
    ["ventes enrichies, une ligne refusée", () => etapesSalesImport(enrichi), () => parseSalesImport(enrichi)],
    [
      "historique HACCP",
      () => etapesHaccpHistory("nettoyage.csv", nettoyages, null, MAINTENANT),
      () => parseHaccpHistory("nettoyage.csv", nettoyages, null, MAINTENANT),
    ],
  ];

  it.each(lectures)("%s : une pause possible toutes les cent lignes, même résultat", async (_, etapes, trait) => {
    expect(pauses(etapes())).toBeGreaterThanOrEqual(LIGNES / LIGNES_PAR_ETAPE);
    expect(await parEtapes(etapes())).toEqual(trait());
  });

  it("les fichiers d'essai sont vraiment lus", () => {
    expect(parseSalesImport(simple).rows).toHaveLength(LIGNES);
    expect(parseSalesImport(enrichi).errors[0]!.line).toBe(702);
    expect(parseHaccpHistory("nettoyage.csv", nettoyages, null, MAINTENANT).rows).toHaveLength(LIGNES);
  });

  it("laisse passer une autre personne pendant une lecture longue", async () => {
    let passages = 0;
    const minuterie = setInterval(() => passages++, 1);
    await parEtapes(
      (function* (): Etapes<void> {
        for (let i = 0; i < 10; i++) {
          const fin = performance.now() + 12;
          while (performance.now() < fin);
          yield;
        }
      })(),
    );
    clearInterval(minuterie);
    expect(passages).toBeGreaterThan(0);
  });

  it("une erreur en cours de lecture remonte telle quelle", async () => {
    const casse = function* (): Etapes<void> {
      yield;
      throw new Error("illisible");
    };
    await expect(parEtapes(casse())).rejects.toThrow("illisible");
    expect(() => dUnTrait(casse())).toThrow("illisible");
  });
});
