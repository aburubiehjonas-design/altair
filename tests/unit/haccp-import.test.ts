import { describe, expect, it } from "vitest";
import {
  checklistConform,
  classifyColumn,
  dedupText,
  kindFromTitle,
  parseConform,
  parseHaccpHistory,
  parseMoment,
  readMarkupTable,
  temperatureText,
  type ImportKind,
} from "@/lib/imports/haccp-history";
import { openHistoryFile } from "@/lib/services/haccp/haccp-import-file";
import { xlsxDoc } from "@/lib/reports/xlsx";
import {
  CLEAN_HEAD,
  CLEAN_ROWS,
  csv,
  htmlXls,
  pdfTable,
  TEMP_HEAD,
  TEMP_ROWS,
  TRACE_HEAD,
  TRACE_ROWS,
} from "../fixtures/haccp-export";

const NOW = { day: "2026-12-22", time: "14:00" };
const read = async (name: string, bytes: Uint8Array, forced: ImportKind | null = null) =>
  parseHaccpHistory(name, (await openHistoryFile(name, bytes)).tables, forced, NOW);

describe("valeurs d'un export HACCP", () => {
  it("lit les dates françaises et ISO, jamais à l'américaine", () => {
    expect(parseMoment("07/11/2026 08:42", null)).toEqual({ day: "2026-11-07", time: "08:42" });
    expect(parseMoment("2026-11-07T08:42:13", null)).toEqual({ day: "2026-11-07", time: "08:42" });
    expect(parseMoment("07/11/26 à 8h42", null)).toEqual({ day: "2026-11-07", time: "08:42" });
    expect(parseMoment("sam. 07/11/2026", "8:05")).toEqual({ day: "2026-11-07", time: "08:05" });
    expect(parseMoment("07/11/2026", null)).toEqual({ day: "2026-11-07", time: null });
    for (const bad of ["11/27/2026", "31/02/2026", "07/11/2026 25:00", "hier", "", "11/07/2026 8:42 PM"])
      expect(parseMoment(bad, null)).toBeNull();
  });

  it("garde la température écrite, sans la recalculer", () => {
    expect(temperatureText("-22.00")).toBe(temperatureText("−22 °C"));
    expect(temperatureText("3,5 °C")).toContain("3,5");
    expect(temperatureText("en panne")).toBe("en panne");
  });

  it("une conformité absente ou incomprise reste inconnue", () => {
    expect(["Conforme", "Oui", "✓", "OK"].map(parseConform)).toEqual([true, true, true, true]);
    expect(["Non conforme", "Non", "✗", "NC"].map(parseConform)).toEqual([false, false, false, false]);
    expect(["", "?", "à voir"].map(parseConform)).toEqual([null, null, null]);
    expect(checklistConform("2 Oui 0 Non 0 Non évalué")).toBe(true);
    expect(checklistConform("2 Oui 1 Non 0 Non évalué")).toBe(false);
  });

  it("« non renseigné » et une phrase ne sont pas une réponse (C01-297)", () => {
    for (const v of ["Non renseigné", "Non applicable", "Non évalué", "Non contrôlé", "1 Oui 1 Non"])
      expect(parseConform(v), v).toBeNull();
    expect(["0", "1", "C", "C - Conforme", "Pas conforme"].map(parseConform)).toEqual([false, true, true, true, false]);
  });

  it("une ligne annulée garde son motif sans compter comme un écart (C07-248)", () => {
    const lire = (annule: string, motif: string) =>
      parseHaccpHistory(
        "releves.csv",
        [
          {
            name: "",
            rows: [
              ["Date et heure", "Équipement", "Température (°C)", "Conforme", "Annulé le", "Motif d'annulation"],
              ["07/11/2026 08:42", "Frigo", "30,0", "non", annule, motif],
            ],
          },
        ],
        null,
        NOW,
      ).rows[0]!;
    const annulee = lire("07/11/2026 08:50", "faute de frappe");
    expect(annulee.conform).toBeNull();
    expect(annulee.detail).toContain("Annulé le : 07/11/2026 08:50");
    expect(annulee.comment).toBe("faute de frappe");
    expect(lire("", "").conform).toBe(false);
  });

  it("une colonne « Non conforme » ou « Refusé » se lit à l'envers (C01-298)", () => {
    const lire = (head: string[], cells: string[]) => {
      const rows = [
        ["Date", "Fournisseur", "Produit", "Température", ...head],
        ["07/11/2026 08:42", "Primeur", "Tomates", "4", ...cells],
      ];
      return parseHaccpHistory("receptions.csv", [{ name: "", rows }], null, NOW).rows[0]!;
    };
    expect(lire(["Non conforme"], ["Oui"]).conform).toBe(false);
    expect(lire(["Non conforme"], ["Non"]).conform).toBe(true);
    expect(lire(["Non-conformité"], ["Aucune"]).conform).toBe(true);
    expect(lire(["Non conforme"], [""]).conform).toBeNull();
    expect(lire(["Conforme"], ["Oui"]).conform).toBe(true);
    // Un texte libre est gardé avec son titre, sans décider à la place du fichier.
    const texte = lire(["Non-conformité"], ["Carton mouillé"]);
    expect(texte.conform).toBeNull();
    expect(texte.detail).toContain("Non-conformité : Carton mouillé");
    // Deux colonnes côte à côte : la croix dit laquelle est cochée.
    expect(lire(["Conforme", "Non conforme"], ["X", ""]).conform).toBe(true);
    expect(lire(["Conforme", "Non conforme"], ["", "X"]).conform).toBe(false);
    const refus = lire(["Refusé"], ["Oui"]);
    expect(refus.conform).toBe(false);
    expect(refus.detail).toContain("Refusé : Oui");
    expect(lire(["Accepté"], ["Oui"]).conform).toBe(true);
  });

  it("tous les titres qui annoncent un écart se lisent à l'envers (C01-318)", () => {
    const lire = (titre: string, valeur: string) =>
      parseHaccpHistory(
        "receptions.csv",
        [
          {
            name: "",
            rows: [
              ["Date", "Fournisseur", "Produit", "Température", titre],
              ["07/11/2026 08:42", "Primeur", "Tomates", "4", valeur],
            ],
          },
        ],
        null,
        NOW,
      ).rows[0]!;
    for (const t of [
      "Non conforme",
      "Non-conforme ?",
      "NON CONFORMES",
      "Non-conformité",
      "Non-conformités",
      "Produit non conforme",
      "Non conforme (O/N)",
      "Pas conforme",
      "NC",
      "Écart",
      "Anomalie",
    ]) {
      expect(lire(t, "Oui").conform, `${t} : Oui`).toBe(false);
      expect(lire(t, "Non").conform, `${t} : Non`).toBe(true);
      expect(lire(t, "").conform, `${t} : vide`).toBeNull();
      expect(lire(t, "Conforme").conform, `${t} : Conforme`).toBe(true);
    }
    expect(["0", "1", "3"].map((v) => lire("Nombre de non-conformités", v).conform)).toEqual([true, false, false]);
    // Différence de température, titre à double sens, écart déjà corrigé : gardé, jamais jugé à la place du fichier.
    expect(lire("Écart", "2").conform).toBeNull();
    expect(lire("Écart", "2").detail).toContain("Écart : 2");
    expect(lire("Non-conformité corrigée", "Non").conform).toBeNull();
    expect(lire("Non-conformité corrigée", "Non").detail).toContain("Non-conformité corrigée : Non");
    // Titres et réponses abrégés (C01-320).
    for (const t of ["N.C.", "Nb NC", "Écart constaté", "Hors norme", "Non conforme (O/N)", "NC (O/N)"])
      expect([lire(t, "Oui").conform, lire(t, "Non").conform], t).toEqual([false, true]);
    expect(["O", "N"].map((v) => lire("Conforme (O/N)", v).conform)).toEqual([true, false]);
    expect(["O", "N"].map((v) => lire("Non conforme (O/N)", v).conform)).toEqual([false, true]);
    expect(["O", "N"].map((v) => lire("Conforme", v).conform)).toEqual([null, null]);
    // Ces titres restent dans le sens habituel.
    for (const t of ["Conforme", "Conformité", "Conforme / Non conforme", "Sans non-conformité"])
      expect([lire(t, "Oui").conform, lire(t, "Non").conform], t).toEqual([true, false]);
  });

  it("reconnaît le registre et les colonnes", () => {
    expect(kindFromTitle("Export_nettoyage_novembre.xls")).toBe("nettoyage");
    expect(kindFromTitle("Contrôle des huiles")).toBe("huiles");
    expect(kindFromTitle("export.csv")).toBeNull();
    expect(classifyColumn("N° de lot")).toBe("lot");
    expect(classifyColumn("Date de création")).toBe("ignore");
  });
});

describe("lecture d'un fichier entier", () => {
  it("donne les mêmes lignes en CSV, faux .xls (HTML), Excel et PDF", async () => {
    const table = [TEMP_HEAD, ...TEMP_ROWS];
    const files: [string, Uint8Array][] = [
      ["export.csv", csv(table)],
      ["export.xls", htmlXls("Températures", table)],
      ["export.xlsx", await xlsxDoc("Températures", TEMP_HEAD, TEMP_ROWS)],
      ["export.pdf", await pdfTable("Relevés de température", TEMP_HEAD, TEMP_ROWS)],
    ];
    for (const [name, bytes] of files) {
      const r = await read(name, bytes);
      expect(r.kinds, name).toEqual(["temperatures"]);
      expect(r.unreadable, name).toEqual([]);
      expect(r.rows, name).toHaveLength(3);
      expect(r.rows[1], name).toMatchObject({
        day: "2026-11-07",
        time: "08:43",
        item: "Congélateur 1",
        value: temperatureText("-22"),
        conform: true,
        by: "Camille",
      });
      expect(r.rows[2]!.conform, name).toBe(false);
    }
    const [a, b] = [await read(...files[0]!), await read(...files[2]!)];
    expect(a.rows.map(dedupText)).toEqual(b.rows.map(dedupText));
  });

  it("lit un PDF de plusieurs pages en entier, sans le pied de page", async () => {
    const rows = Array.from({ length: 45 }, (_, i) => [
      `${String((i % 28) + 1).padStart(2, "0")}/11/2026 09:${String(i).padStart(2, "0")}`,
      `Frigo ${i}`,
      "Froid positif",
      "3.0",
      "Conforme",
      "Camille",
      "",
    ]);
    const r = await read("t.pdf", await pdfTable("Températures", TEMP_HEAD, rows));
    expect(r.rows).toHaveLength(45);
    expect(r.rows[44]!.item).toBe("Frigo 44");
    expect(r.unreadable).toEqual([]);
  });

  it("nettoyage, traçabilité : élément, détail et valeur lisibles", async () => {
    const n = await read("n.csv", csv([CLEAN_HEAD, ...CLEAN_ROWS]));
    expect(n.kinds).toEqual(["nettoyage"]);
    expect(n.rows[0]).toMatchObject({ item: "Cuisine › Plan de travail, sols", conform: null, by: "Sacha" });
    const t = await read("t.csv", csv([TRACE_HEAD, ...TRACE_ROWS]));
    expect(t.kinds).toEqual(["tracabilite"]);
    expect(t.rows[0]).toMatchObject({ item: "Crème entière", time: null, value: "DLC 20/11/2026" });
    expect(t.rows[0]!.detail).toContain("lot LOT-4471");
  });

  it("réceptions, huiles, listes de contrôle", async () => {
    const rec = await read(
      "r.csv",
      csv([
        ["Date", "Fournisseur", "Produit", "Température", "N° BL", "Conforme"],
        ["07/11/2026 07:10", "Primeur Test", "Salade", "4", "BL-88", "Oui"],
      ]),
    );
    expect(rec.kinds).toEqual(["receptions"]);
    expect(rec.rows[0]).toMatchObject({ item: "Primeur Test", conform: true });
    expect(rec.rows[0]!.detail).toContain("BL BL-88");
    const oil = await read(
      "h.csv",
      csv([
        [
          "Date et Heures",
          "Bac à Huile",
          "Type de contrôle",
          "Température",
          "Conformité T°C",
          "Polarité",
          "Conformité %",
          "Action corrective",
          "Fait par",
        ],
        ["07/11/2026 11:00", "Bac 1", "Contrôle", "175", "Conforme", "26", "Non conforme", "Huile changée", "Sacha"],
      ]),
    );
    expect(oil.kinds).toEqual(["huiles"]);
    expect(oil.rows[0]).toMatchObject({ item: "Bac 1", conform: false, action: "Huile changée" });
    const list = await read(
      "c.csv",
      csv([
        ["Date et Heure", "Nom d'utilisateur", "Nom de la Checklist", "Résumé", "Actions"],
        ["07/11/2026 09:00", "Camille", "Ouverture", "2 Oui 1 Non 0 Non évalué", "voir"],
      ]),
    );
    expect(list.kinds).toEqual(["checklists"]);
    expect(list.rows[0]).toMatchObject({ item: "Ouverture", conform: false, by: "Camille" });
  });

  it("« Relevé du », codes HTML dans les cellules, plage de l'équipement", async () => {
    const r = await read(
      "export.xlsx",
      await xlsxDoc(
        "Export",
        [
          "Relevé du",
          "Nom de l'équipement",
          "Type d'équipement",
          "Température",
          "Date de création",
          "Conforme / Non Conforme",
          "Action corrective",
          "Employé",
        ],
        [
          [
            "31/10/2026 15:14",
            "FRIGO 1",
            "Frigo [0.00°C->4.00°C]",
            " 3.00",
            "31/10/2026 15:15",
            "ok",
            "",
            "L&#039;Exemple",
          ],
          [
            "31/10/2026 15:15",
            "FRIGO 2",
            "Frigo [0.00°C->4.00°C]",
            " 9.00",
            "31/10/2026 15:15",
            "inconnu",
            "Porte fermée",
            "Lou",
          ],
        ],
      ),
    );
    expect(r.kinds).toEqual(["temperatures"]);
    expect(r.rows[0]).toMatchObject({ item: "FRIGO 1", conform: true, by: "L'Exemple", value: temperatureText("3") });
    expect(r.rows[0]!.detail).toBe(`Frigo (${temperatureText("0")} à ${temperatureText("4")})`);
    // Conformité incomprise : ni oui ni non, mais le mot du fichier reste lisible.
    expect(r.rows[1]).toMatchObject({ conform: null, action: "Porte fermée" });
    expect(r.rows[1]!.detail).toContain("Conformité : inconnu");
  });

  it("listes de contrôle en trois colonnes, réceptions avec motif et livraison refusée", async () => {
    const c = await read(
      "export.csv",
      csv([
        ["Date et Heure", "Nom d'utilisateur", "Nom de la Checklist", "Oui", "Non", "Non évalué"],
        ["10/12/2026 21:20", "Lou", "Ouverture", " 2", " 0", " 0"],
        ["09/12/2026 21:20", "Lou", "Ouverture", " 1", " 1", " 0"],
        ["08/12/2026 21:20", "Lou", "Ouverture", " 1", " 0", " 1"],
      ]),
    );
    expect(c.kinds).toEqual(["checklists"]);
    expect(c.rows.map((r) => r.conform)).toEqual([true, false, null]);
    expect(c.rows[0]).toMatchObject({ value: "2 Oui 0 Non 0 Non évalué", detail: "" });
    const r = await read(
      "export.csv",
      csv([
        [
          "Relevé du",
          "Employé",
          "Type",
          "Catégorie",
          "Conforme",
          "Livraison Refusée / Acceptée",
          "Fournisseurs",
          "Motifs de non-conformité",
          "Information additionnelle",
        ],
        [
          "10/12/2026 08:20",
          "Lou",
          "Frais",
          "Viande",
          "Non",
          "Refusée",
          "Boucherie Test",
          "Emballage ouvert",
          "Repris par le livreur",
        ],
      ]),
    );
    expect(r.kinds).toEqual(["receptions"]);
    expect(r.rows[0]).toMatchObject({
      item: "Boucherie Test",
      value: "Refusée",
      conform: false,
      comment: "Emballage ouvert · Repris par le livreur",
      by: "Lou",
    });
  });

  it("un classeur avec un registre par onglet : chaque ligne garde le sien", () => {
    const r = parseHaccpHistory(
      "export.xlsx",
      [
        { name: "Températures", rows: [TEMP_HEAD, ...TEMP_ROWS] },
        { name: "Nettoyage", rows: [CLEAN_HEAD, ...CLEAN_ROWS] },
      ],
      null,
      NOW,
    );
    expect(r.kinds).toEqual(["temperatures", "nettoyage"]);
    expect(r.rows.map((x) => x.kind)).toEqual([...Array(3).fill("temperatures"), ...Array(2).fill("nettoyage")]);
  });

  it("compte et montre les lignes illisibles ou futures, sans les inventer", async () => {
    const r = await read(
      "t.csv",
      csv([
        TEMP_HEAD,
        TEMP_ROWS[0]!,
        ["pas une date", "Frigo bar", "", "3", "Conforme", "Camille", ""],
        ["23/12/2026 08:00", "Frigo bar", "", "3", "Conforme", "Camille", ""],
        ["07/11/2026 08:44", "Frigo bar", "", "", "Conforme", "Camille", ""],
        ["Total", "", "", "", "", "", ""],
      ]),
    );
    expect(r.rows).toHaveLength(1);
    expect(r.unreadable.map((u) => u.reason)).toEqual(["date illisible", "date dans le futur", "température absente"]);
  });

  it("refuse un fichier sans tableau ou d'un autre format", async () => {
    await expect(read("x.csv", csv([["bonjour"], ["rien"]]))).rejects.toThrow(/Aucun tableau reconnu/);
    await expect(read("photo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0]))).rejects.toThrow(/Format non reconnu/);
    await expect(openHistoryFile("vide.csv", new Uint8Array())).rejects.toThrow(/vide/);
  });

  it("tableau XML 2003 et icône de conformité dans du HTML", () => {
    const xml = `<?xml version="1.0"?><Workbook><Worksheet ss:Name="Nettoyage"><Table><Row><Cell><Data ss:Type="String">Date</Data></Cell><Cell ss:Index="3"><Data ss:Type="String">Zone &amp; poste</Data></Cell></Row></Table></Worksheet></Workbook>`;
    expect(readMarkupTable(xml)).toEqual([{ name: "Nettoyage", rows: [["Date", "", "Zone & poste"]] }]);
    expect(readMarkupTable(`<table><tr><td><img src="x" alt="Conforme"></td></tr></table>`)[0]!.rows).toEqual([
      ["Conforme"],
    ]);
  });
});
