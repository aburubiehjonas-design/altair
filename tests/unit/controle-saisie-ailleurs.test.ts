import { describe, expect, it } from "vitest";
import { controleSaisie, type ShiftAilleurs } from "@/lib/team/controle-saisie";
import { packAilleurs, pointsAilleurs } from "@/lib/team/ailleurs-pack";
import { checkEmployeeWeek } from "@/lib/team/planning";

const saisie = (date: string, startTime: string, endTime: string, ailleurs: ShiftAilleurs[], sansRepos?: string[]) =>
  controleSaisie(
    { employeeId: "e", date, startTime, endTime, pause: "" },
    { shifts: [], absences: [], ailleurs, sansRepos },
  ).points;
const la = (date: string, startTime?: string, endTime?: string): ShiftAilleurs => ({
  id: `${date}${startTime}`,
  employeeId: "e",
  date,
  away: true,
  ...(startTime ? { startTime, endTime, place: "Resto B" } : {}),
});

describe("saisie d'un shift quand la personne est prévue dans un autre restaurant (tour 244)", () => {
  it("chevauchement et trajet : le restaurant est nommé", () => {
    expect(saisie("2027-01-12", "11:00", "15:00", [la("2027-01-12", "14:00", "18:00")])).toEqual([
      "Chevauche son shift de 14h00 à 18h00 (Resto B).",
    ]);
    expect(saisie("2027-01-12", "11:00", "15:00", [la("2027-01-12", "15:00", "18:00")])).toEqual([
      "Aucun temps pour rejoindre son shift de 15h00 à 18h00 (Resto B).",
    ]);
    expect(saisie("2027-01-12", "11:00", "15:00", [la("2027-01-12", "18:00", "22:00")])).toEqual([]);
  });

  it("11 h de repos, avant comme après, nuit comprise ; une seule ligne, la plus courte", () => {
    expect(saisie("2027-01-13", "09:00", "15:00", [la("2027-01-12", "18:00", "01:00")])).toEqual([
      "Repos de 8h après son shift du 12/01 de 18h00 à 1h00 (Resto B) : 11 h minimum.",
    ]);
    expect(saisie("2027-01-13", "17:00", "23:30", [la("2027-01-14", "08:00", "12:00")])[0]).toContain(
      "avant son shift du 14/01",
    );
    expect(
      saisie("2027-01-13", "09:00", "23:00", [
        la("2027-01-12", "18:00", "01:00"),
        la("2027-01-14", "09:00", "12:00"),
      ]).filter((x) => x.startsWith("Repos")),
    ).toHaveLength(1);
    expect(saisie("2027-01-13", "09:00", "15:00", [la("2027-01-12", "18:00", "22:00")])).toEqual([]);
    // Dirigeant : aucun repos imposé.
    expect(saisie("2027-01-13", "09:00", "15:00", [la("2027-01-12", "18:00", "01:00")], ["e"])).toEqual([]);
  });

  it("restaurant que le compte ne voit pas : le jour est dit, ni le lieu ni les horaires", () => {
    expect(saisie("2027-01-12", "", "", [la("2027-01-12")])).toEqual([
      "Déjà prévu dans un autre restaurant le 12/01 : voyez avec son responsable.",
    ]);
    expect(saisie("2027-01-13", "09:00", "15:00", [la("2027-01-12")])).toEqual([]);
  });

  it("les alertes de la semaine nomment les deux restaurants, seulement s'ils sont différents", () => {
    const x = (id: string, establishmentId: string, date: string, startTime: string, endTime: string) => ({
      id,
      employeeId: "e",
      team: "Salle",
      date,
      startTime,
      endTime,
      breakMinutes: 0,
      establishmentId,
    });
    const places = new Map([
      ["a", "Resto A"],
      ["b", "Resto B"],
    ]);
    const messages = (second: string) =>
      checkEmployeeWeek(
        "e",
        "Salle",
        "2027-01-11",
        [x("1", "a", "2027-01-12", "18:00", "23:30"), x("2", second, "2027-01-13", "08:00", "12:00")],
        [],
        { places },
      ).map((a) => a.message);
    expect(messages("b")).toContain("Repos de 8h30 avant le 13/01 (Resto A, puis Resto B) : 11 h minimum");
    expect(messages("a")).toContain("Repos de 8h30 avant le 13/01 : 11 h minimum");
  });
});

it("volet « Nouveau shift » : plusieurs personnes et jours, forme compacte envoyée à la grille", () => {
  const shifts = [
    la("2027-01-10", "18:00", "23:30"),
    la("2027-01-12", "14:00", "18:00"),
    la("2027-01-13"),
    { ...la("2027-01-14", "10:00", "15:00"), away: undefined },
  ];
  const pack = packAilleurs(
    "2027-01-11",
    { shifts, absences: [{ employeeId: "f", date: "2027-01-12", kind: "conge_paye", part: "journee" }] },
    [],
  );
  expect(pack.who).toEqual({ e: "0 18:00 23:30 0;2 14:00 18:00 0;3" });
  const points = (dates: string[], start: string, end: string) =>
    pointsAilleurs(pack, "2027-01-11", {
      people: [
        { id: "e", name: "Omar" },
        { id: "f", name: "Ana" },
        { id: "z", name: "Zoé" },
      ],
      dates,
      services: [{ start, end }],
    });
  expect(points(["2027-01-11", "2027-01-12"], "09:00", "15:00")).toEqual([
    "Omar : Repos de 9h30 après son shift du 10/01 de 18h00 à 23h30 (Resto B) : 11 h minimum.",
    "Omar : Chevauche son shift de 14h00 à 18h00 (Resto B).",
    "Ana : Congé payé posé le 12/01.",
  ]);
  expect(points(["2027-01-13"], "", "")).toEqual([
    "Omar : Déjà prévu dans un autre restaurant le 13/01 : voyez avec son responsable.",
  ]);
  // Une faute de frappe (plus de 12 h) est déjà dite sous les horaires, sans nom.
  expect(points(["2027-01-16"], "10:00", "09:00")).toEqual([]);
});
