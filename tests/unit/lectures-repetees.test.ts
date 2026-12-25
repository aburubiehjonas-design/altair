/**
 * Tour 52 (C13-139 à C13-141) : une expression qui peut lire la même répétition de deux façons double son temps à chaque
 * tour ; trente répétitions suffisent à arrêter le serveur. Chaque lecteur trouvé reçoit ici sa répétition.
 */
import { describe, expect, it } from "vitest";
import { calculette } from "@/lib/ialtair/calculette";
import { documentDemande } from "@/lib/ialtair/precision";
import { parseDeliveryNoteText, parseProductLine } from "@/lib/ocr/delivery-note-text";

const CAS: readonly [string, (n: number) => unknown][] = [
  ["question de calcul", (n) => calculette(`12 plats a 15 €${" ca fait combien".repeat(n)} alors`)],
  ["document cherché", (n) => documentDemande(`cherche${" d un".repeat(n)} ramonage`)],
  ["document cherché, « de la »", (n) => documentDemande(`contrat parle${" de la de l".repeat(n)}`)],
  ["colonnes vides d'un tarif", (n) => parseProductLine(`Tomate${"\t\t ".repeat(n)}x 12 kg 3,50 42,00`)],
  ["colonnes vides d'un bon", (n) => parseDeliveryNoteText(`Tomate${"\t\t ".repeat(n)}x 12 kg 3,50 42,00`, [])],
  ["numéro de bon éloigné", (n) => parseDeliveryNoteText(`bon de livraison${" ".repeat(n * 30)}!\n`.repeat(30), [])],
];

describe("textes répétitifs", () => {
  it.each(CAS)("%s : lu d'un trait", (_nom, lire) => {
    const debut = performance.now();
    for (const n of [1, 10, 20, 32]) lire(n);
    expect(performance.now() - debut).toBeLessThan(500);
  });
  it("mêmes réponses qu'avant sur les phrases ordinaires", () => {
    expect(documentDemande("cherche le mot ramonage dans mes documents")).toEqual(["ramonage"]);
    expect(documentDemande("quel document parle de la hotte")).toEqual(["hotte"]);
    expect(documentDemande("trouve d une assurance dans mes contrats")).toEqual(["assurance"]);
  });
});
