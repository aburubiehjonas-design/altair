import { describe, expect, it } from "vitest";
import { horairesDe, heureDe, jourDe, parsePlanningFile, trouverSalarie } from "@/lib/imports/planning-file";

const LUNDI = "2027-01-04";
const csv = (t: string) => new TextEncoder().encode(t);
const lire = (t: string) => parsePlanningFile("p.csv", csv(t), LUNDI);
const court = (t: string) => lire(t).shifts.map((s) => `${s.nom} ${s.date.slice(5)} ${s.start}-${s.end}`);

describe("jours et heures écrits librement (tour 253)", () => {
  it.each([
    ["Lundi", "2027-01-04"],
    ["dim.", "2027-01-10"],
    ["Lun 04/01", "2027-01-04"],
    ["mardi 5 janvier", "2027-01-05"],
    ["04/01/2027", "2027-01-04"],
    ["28/12", "2026-12-28"],
    ["2027-01-06", "2027-01-06"],
    ["Mer. 6", "2027-01-06"],
    ["Mer. 9", null],
    ["31/02/2027", null],
    ["Total", null],
    ["Marie", null],
    ["Mardi gras party", null],
    ["10h-15h", null],
  ])("jour « %s » → %s", (v, d) => expect(jourDe(v, LUNDI)).toBe(d));

  it.each([
    ["10h", "10:00"],
    ["9h5", null],
    ["10.30", "10:30"],
    ["10:30:00", "10:30"],
    ["24h", "00:00"],
    ["25h", null],
    ["0.4375", null],
  ])("heure « %s » → %s", (v, h) => expect(heureDe(v)).toBe(h));

  it.each([
    ["10h-15h", "10:00-15:00/0"],
    ["10:00 - 15:00 / 18:30 - 23:00", "10:00-15:00/0 18:30-23:00/0"],
    ["10h-15h/18h-00h", "10:00-15:00/0 18:00-00:00/0"],
    ["de 10h à 15h30", "10:00-15:30/0"],
    ["10h/15h", "10:00-15:00/0"],
    ["10-15", "10:00-15:00/0"],
    ["Bar 18h → 2h", "18:00-02:00/0"],
    ["9h-17h pause 30", "09:00-17:00/30"],
    ["10:00-15:00 (p.30) Terrasse", "10:00-15:00/30"],
    ["9h-18h (1h) ", "09:00-18:00/0"],
    ["9h-18h pause 1h", "09:00-18:00/60"],
    ["10h\n15h", "10:00-15:00/0"],
    ["10h-15h 18h", null],
    ["04/01", null],
    ["8h", null],
    ["10h-10h", null],
    ["10h-29h", null],
  ])("case « %s » → %s", (v, r) =>
    expect(
      horairesDe(v)
        ?.map((x) => `${x.start}-${x.end}/${x.breakMinutes}`)
        .join(" ") ?? null,
    ).toBe(r),
  );
});

describe("planning déposé (tour 253)", () => {
  it("grille : jours sans date, coupure, repos, congé, case illisible, total ignoré", () => {
    const r = lire(
      "Planning Bistrot;;;;\nSalarié;Lundi;Mardi;Mercredi;Total\nAna Fictive;10h-15h / 18h-23h;R;CP;10h\nBob Essai;soir;;9h-17h;8h\n",
    );
    expect(r.shifts.map((s) => `${s.nom} ${s.date} ${s.start}-${s.end}`)).toEqual([
      "Ana Fictive 2027-01-04 10:00-15:00",
      "Ana Fictive 2027-01-04 18:00-23:00",
      "Bob Essai 2027-01-06 09:00-17:00",
    ]);
    expect(r.repos).toBe(1);
    expect(r.absences).toEqual([{ ligne: "ligne 3", nom: "Ana Fictive", date: "2027-01-06", texte: "CP" }]);
    expect(r.illisibles).toEqual([{ ligne: "ligne 4", nom: "Bob Essai", date: "2027-01-04", texte: "soir" }]);
  });

  it("grille : jour sur deux colonnes, salarié sur deux lignes, deux semaines à la suite, dates sous les jours", () => {
    expect(court(";Lundi;;Mardi;\n;midi;soir;midi;soir\nAna;10h-15h;18h-23h;;18h-22h\n")).toEqual([
      "Ana 01-04 10:00-15:00",
      "Ana 01-04 18:00-23:00",
      "Ana 01-05 18:00-22:00",
    ]);
    expect(court("Nom;Lundi;Mardi\nAna;10h-15h;\n;18h-23h;\n")).toEqual([
      "Ana 01-04 10:00-15:00",
      "Ana 01-04 18:00-23:00",
    ]);
    expect(court(";Lundi;;Mardi;\nAna;10:00;15:00;11:00;16:00\n")).toEqual([
      "Ana 01-04 10:00-15:00",
      "Ana 01-05 11:00-16:00",
    ]);
    expect(
      court(
        "Semaine du 04/01/2027 au 10/01\n;Lundi;Mardi\nAna;10h-15h;\nSemaine du 11/01/2027 au 17/01\n;Lundi;Mardi\nAna;;9h-14h\n",
      ),
    ).toEqual(["Ana 01-04 10:00-15:00", "Ana 01-12 09:00-14:00"]);
    expect(court("Nom;Lundi;Mardi\n;11/01/2027;12/01/2027\nAna;10h-15h;\n")).toEqual(["Ana 01-11 10:00-15:00"]);
  });

  it("liste : une ligne par service, pause, ligne de repos sans heures, heure manquante dite", () => {
    const r = lire(
      "Prénom;Nom;Date;Heure de début;Heure de fin;Pause\nAna;Fictive;04/01/2027;10:00;15:00;30\nAna;Fictive;05/01/2027;;;\nBob;Essai;06/01/2027;18:00;;\n",
    );
    expect(r.shifts).toEqual([
      { ligne: "ligne 2", nom: "Ana Fictive", date: "2027-01-04", start: "10:00", end: "15:00", breakMinutes: 30 },
    ]);
    expect(r.illisibles).toHaveLength(1);
  });

  it("fichier sans aucun jour : le refus dit ce qu'il faut", () => {
    expect(() => lire("Prénom;Nom\nAna;Fictive\n")).toThrow(/une ligne avec les jours/);
    expect(() => parsePlanningFile("p.pdf", csv("x"), LUNDI)).toThrow(/xlsx/);
  });
});

it("retrouve la fiche d'un nom écrit librement, sans jamais choisir entre deux", () => {
  const p = (id: string, firstName: string, birthName: string, lastName: string | null = null) => ({
    id,
    firstName,
    birthName,
    lastName,
  });
  const equipe = [
    p("1", "Ana", "Fictive"),
    p("2", "Ana", "Essai"),
    p("3", "Zoé", "Martin-Test", "Durand"),
    p("4", "伟", "李"),
  ];
  const id = (nom: string) => {
    const r = trouverSalarie(nom, equipe);
    return typeof r === "string" ? r : r.id;
  };
  expect(id("FICTIVE Ana")).toBe("1");
  expect(id("Ana E.")).toBe("2");
  expect(id("Ana")).toBe("plusieurs");
  expect(id("zoe")).toBe("3");
  expect(id("Zoé Durand")).toBe("3");
  expect(id("Salle Zoé Durand")).toBe("3");
  expect(id("李 伟")).toBe("4");
  expect(id("Inconnue Totale")).toBe("inconnu");
});
