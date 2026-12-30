/** Audit 360°, chantier 06, tours 261 à 263 : un PDF se lit comme on le voit, pas dans l'ordre où il est écrit (C06-472 à C06-476). */
import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { guessDocument } from "@/lib/administratif/read-document";
import { readResult } from "@/lib/administratif/report-result";
import { visualText } from "@/lib/files/pdf-lignes";
import { readRepairDocument } from "@/lib/maintenance/document-reader";
import { parseInvoiceText } from "@/lib/maintenance/invoice-text";

type Cell = [x: number, y: number, text: string];
async function lire(cells: Cell[]) {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const [x, y, t] of cells) page.drawText(t, { x, y, size: 10, font });
  return readRepairDocument(await doc.save(), "application/pdf");
}
const page = (cells: Cell[]) => visualText([cells.map(([x, y, str]) => ({ x, y, str }))]);

describe("facture ou devis de réparation", () => {
  it("chaque montant garde son libellé, même écrit avant lui", async () => {
    const r = await lire([
      [50, 800, "Froid Fictif SARL"],
      [50, 780, "Facture N° F-78"],
      [50, 760, "Date 03/12/2026"],
      [450, 400, "450,00 €"],
      [350, 400, "Total HT"],
      [450, 385, "90,00 €"],
      [350, 385, "TVA 20 %"],
      [450, 370, "540,00 €"],
      [350, 370, "Total TTC"],
    ]);
    expect(r).toMatchObject({ totalHt: "450.00", totalVat: "90.00", totalTtc: "540.00", consistent: true });
  });

  it("numéro et date sous leur titre, nom sans le mot d'à côté", async () => {
    const r = await lire([
      [50, 800, "Froid Fictif SARL"],
      [400, 800, "FACTURE"],
      [50, 700, "Numéro"],
      [150, 700, "Échéance"],
      [250, 700, "Date"],
      [350, 700, "Client"],
      [50, 685, "F-2026-12"],
      [150, 685, "03/01/2027"],
      [250, 685, "03/12/2026"],
      [350, 685, "Bistrot Fictif"],
      [350, 400, "Total HT"],
      [450, 400, "450,00 €"],
      [350, 370, "Total TTC"],
      [450, 370, "540,00 €"],
    ]);
    expect(r).toMatchObject({ number: "F-2026-12", date: "2026-12-03", seller: "Froid Fictif SARL" });
  });

  it("l'échéance écrite au-dessus de sa date ne date pas la facture", () => {
    const r = parseInvoiceText(
      "Froid Fictif\nFacture n° F-83\nDate d'échéance\n27/01/2027\nParis, le 28/12/2026\nTotal TTC 12,00",
    );
    expect(r.date).toBe("2026-12-28");
    expect(parseInvoiceText("Froid Fictif\nÉchéance 27/01/2027 Fait le 28/12/2026\nTotal TTC 12,00").date).toBe(
      "2026-12-28",
    );
  });
});

describe("totaux en ligne sous leurs titres", () => {
  const lu = (t: string) => parseInvoiceText(`Froid Fictif\nFacture n° F-1\n${t}`);
  it("chaque titre prend le montant du dessous", () => {
    const attendu = { totalHt: "1450.00", totalVat: "290.00", totalTtc: "1740.00", consistent: true };
    expect(lu("Total HT TVA Total TTC\n1 450,00 € 290,00 € 1 740,00 €")).toMatchObject(attendu);
    expect(lu("Total HT TVA 20 % Total TTC Net à payer\n1450,00 290,00 1740,00 1740,00")).toMatchObject(attendu);
  });
  it("un récapitulatif par taux ne donne pas les totaux", () => {
    const r = lu("Base HT Montant TVA Total TTC\n100,00 10,00 110,00\n200,00 40,00 240,00");
    expect(r).toMatchObject({ totalHt: null, totalTtc: null });
  });
  it("une TVA sans son taux est lue, un taux seul ou un numéro de TVA non", () => {
    expect(lu("Total HT 450,00\nTVA 90,00\nTotal TTC 540,00").totalVat).toBe("90.00");
    expect(lu("TOTAL H.T. EUR 1 450,00\nT.V.A. : EUR 1 290,00\nTotal TTC 2 740,00").totalVat).toBe("1290.00");
    expect(lu("Total HT 450,00\nTVA 20,00 %\nTVA FR12 123 456 789\nTotal TTC 540,00").totalVat).toBeNull();
  });
});

describe("facture d'artisan", () => {
  const lu = (t: string) => parseInvoiceText(`Froid Fictif\nFacture n° F-1\n${t}`);
  it("le montant écrit avant HT ou TTC est lu, pas le tarif de l'heure", () => {
    expect(lu("Main d'œuvre 65,00 € HT\nPièce 40,00 € HT\nTotal : 105,00 € HT soit 126,00 € TTC")).toMatchObject({
      totalHt: "105.00",
      totalTtc: "126.00",
    });
    expect(lu("Réparation du four 120,00 € TTC").totalTtc).toBe("120.00");
    expect(lu("Taux horaire 65,00 € HT").totalHt).toBeNull();
    expect(lu("Joint 65,00 € HT\nPièce 40,00 € HT").totalHt).toBeNull();
    expect(lu("Total général HT 100,00\nTotal général TTC 120,00")).toMatchObject({
      totalHt: "100.00",
      totalTtc: "120.00",
    });
  });
  it("le jour du paiement ne date pas la facture", () => {
    expect(lu("Total TTC 120,00\nPayé le 04/12/2026 par carte").date).toBeNull();
    expect(lu("Réglée le 04/12/2026\nLe 01/12/2026\nTotal TTC 120,00").date).toBe("2026-12-01");
  });
});

describe("rapport de contrôle", () => {
  it("la prochaine visite n'est plus prise pour la date du contrôle", () => {
    const text = page([
      [50, 800, "Rapport de vérification des extincteurs"],
      [300, 760, "08/04/2026"],
      [50, 760, "Date de vérification"],
      [300, 740, "08/04/2027"],
      [50, 740, "Prochaine vérification"],
    ]);
    expect(guessDocument(text, "")).toEqual({ piece: "ext", issuedOn: "2026-04-08", expiresOn: "2027-04-08" });
  });

  it("« Non conforme » dans la case d'un tableau est proposé, un nombre de défauts aussi", () => {
    expect(readResult("N° Type Résultat\n1 Eau Conforme\n2 CO2 Non conforme")).toBe("non_conforme");
    expect(readResult("Résultat Non conforme")).toBe("non_conforme");
    expect(readResult("Extincteur n° 10 Non conforme")).toBe("non_conforme");
    expect(readResult("Nombre de non-conformités 2")).toBe("reserves");
    expect(readResult("Nombre total d'anomalies relevées : 3")).toBe("reserves");
  });

  it("les constats courants sont proposés (C06-478, C06-479)", () => {
    const vus = [
      "Étage 0 Porte coupe-feu Non conforme",
      "Extincteur sans plombage Non conforme",
      "Avis : ☐ favorable ☒ défavorable",
      "Anomalies : ☒ oui ☐ non",
      "Anomalies : oui ☒ non ☐",
      "Résultat non satisfaisant",
      "État : mauvais",
      "Extincteur 3 NC",
      "Mise en conformité nécessaire",
      "Conduit encrassé, ramonage à refaire",
      "Nettoyage impossible : trappe d'accès absente",
      "Pression insuffisante",
      "Extincteur n° 2 déchargé",
      "Date de validité dépassée",
      "Issue de secours encombrée",
      "Voyant défaut allumé",
      "Conduit non étanche",
      "Extincteur vide",
      "Bloc secours éteint",
      "Hotte encrassée",
      "Joint défectueux non remplacé, à changer",
      "Danger grave et immédiat",
      "Goupille absente",
      "L'installation présente un danger",
      "Nombre de NC : 3",
      "Extincteur n° 1 remplacé, extincteur n° 2 périmé",
    ];
    for (const t of vus) expect(readResult(t), t).not.toBeNull();
  });

  it("un bon rapport ne propose aucun défaut", () => {
    const bons = [
      "L'installation n'est pas non conforme",
      "Ni appareil ni conduit non conforme",
      "Le matériel non conforme doit être remplacé sans délai",
      "Résultat : satisfaisant / non satisfaisant",
      "État : bon / moyen / mauvais",
      "Point contrôlé C NC SO",
      "C NC",
      "Anomalies : ☐ oui ☒ non",
      "Réserves : ☐ oui ☐ non",
      "Avis favorable ☒ défavorable ☐",
      "En cas de pression insuffisante, remplacer",
      "Issues de secours non encombrées",
      "Plombage non cassé",
      "Ramonage à refaire avant le 12/05/2027",
      "Extincteur : essai de décharge électrique",
      "Pas de voyant défaut allumé",
      "Mise en conformité réalisée",
      "Ramonage impossible : non",
      "Nettoyage incomplet : non",
      "Goupille absente : non",
      "Date de validité dépassée : non",
      "Filtre cassé ? Non",
      "Résultat : négatif à la recherche de fuite",
      "Le contrôle est négatif, aucune trace de nuisible",
      "Joint défectueux remplacé ce jour",
      "Goupille cassée changée par nos soins",
      "Filtre déchiré remplacé lors de la visite",
      "Nettoyage partiel inclus au contrat",
      "Contrôle partiel annuel prévu au contrat",
      "Extincteurs vérifiés, décharge d'essai réalisée",
      "Le voyant défaut ne s'allume pas",
      "Mise en conformité obligatoire effectuée en 2024",
      "Points NC",
      "L'installation ne présente aucun danger grave ou immédiat",
      "Ne présente pas de danger immédiat",
      "Absence de danger grave et immédiat",
      "Danger grave et immédiat : non",
      "Appareil non dangereux",
      "Équipements dangereux : néant",
      "Aucune hotte encrassée",
      "Hotte encrassée avant nettoyage, propre après",
      "Filtres encrassés nettoyés ce jour",
      "Extincteur n° 3 périmé remplacé",
      "Remplacement des filtres encrassés",
      "Tout appareil dangereux est à signaler",
      "Trappe absente ajoutée lors de la visite",
      "Contrôle impossible sans coupure : prévenir le client",
      "L'installation ne peut entraîner des risques d'incendie ou d'explosion",
    ];
    for (const t of bons) expect(readResult(t), t).toBeNull();
  });

  it("date de la visite et « dans 6 mois » (C06-481)", () => {
    expect(guessDocument("Dégraissage hotte\nDate visite 12/05/2026\nProchain dégraissage dans 6 mois", "")).toEqual({
      piece: "hotte",
      issuedOn: "2026-05-12",
      expiresOn: "2026-11-12",
    });
    expect(guessDocument("Extincteurs\nLe technicien est intervenu le 08/04/2026", "").issuedOn).toBe("2026-04-08");
  });

  it("une légende, un titre de colonne ou un compte à zéro ne sont pas des défauts", () => {
    for (const t of [
      "Non conforme",
      "Désignation Conforme Non conforme",
      "C : conforme NC : non conforme",
      "Conforme Sans objet Non conforme",
      "Nombre de non conforme",
      "Aucun élément non conforme",
      "Aucun appareil non conforme.",
      "Il n'y a pas d'extincteur non conforme",
      "Pas de point non conforme",
      "Installation sans élément non conforme",
      "Zéro point non conforme",
      "0 non conforme",
      "Cocher la case si non conforme",
      "Nombre de non-conformités 0",
      "Nombre d'anomalies 0/12",
      "1 Eau Conforme\n2 CO2 Conforme",
    ])
      expect(readResult(t), t).toBeNull();
  });
});
