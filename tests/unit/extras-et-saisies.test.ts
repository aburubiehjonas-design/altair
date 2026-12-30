import { describe, expect, it } from "vitest";
import { avantDePublier } from "@/lib/team/avant-publier";
import { controleSaisie } from "@/lib/team/controle-saisie";
import { texteHeuresValidees, texteHoraires } from "@/lib/team/partage-horaires";

const days = ["2027-03-01", "2027-03-02", "2027-03-03", "2027-03-04", "2027-03-05", "2027-03-06", "2027-03-07"];
const s = (date: string, startTime: string, endTime: string, id = date + startTime) => ({
  id,
  employeeId: "noa",
  date,
  startTime,
  endTime,
});

describe("horaires envoyés à un extra (tours 232 et 233)", () => {
  const base = { prenom: "Noa", restaurant: "Brasserie Démo", days };
  it("jours à venir seulement, coupure sur une ligne", () => {
    const shifts = [
      s("2027-03-03", "18:30", "22:00"),
      s("2027-03-03", "10:30", "14:30"),
      s("2027-03-01", "10:00", "14:00"),
    ];
    expect(texteHoraires({ ...base, shifts, today: "2027-03-02" })).toBe(
      "Bonjour Noa, vos horaires chez Brasserie Démo :\nMercredi 03/03 : 10h30-14h30 et 18h30-22h00",
    );
    expect(texteHoraires({ ...base, shifts, today: "2027-03-04" })).toBeNull();
  });
  it("heures validées : les vraies, sans les absents ni ce qui n'est pas validé", () => {
    const f = (x: object) => ({
      ...s("2027-03-05", "18:00", "23:00"),
      breakMinutes: 0,
      actualStart: null,
      actualEnd: null,
      actualBreakMinutes: null,
      noShow: false,
      validatedAt: new Date("2027-03-05T23:30:00Z"),
      ...x,
    });
    expect(
      texteHeuresValidees({
        ...base,
        shifts: [f({ actualStart: "18:10", actualEnd: "23:40", actualBreakMinutes: 30 })],
      }),
    ).toBe(
      "Bonjour Noa, vos heures validées chez Brasserie Démo :\nVendredi 05/03 : 18h10-23h40, pause 30 min, soit 5h",
    );
    expect(texteHeuresValidees({ ...base, shifts: [f({ noShow: true }), f({ validatedAt: null })] })).toBeNull();
    expect(texteHeuresValidees({ ...base, shifts: [f({}), f({ date: "2027-03-06" })] })).toContain("Total : 10h");
  });
  it("« Avant de publier » nomme qui ne recevra rien", () => {
    const w = (employee: object) =>
      avantDePublier(
        {
          days,
          rows: [
            {
              employee: { id: "noa", email: null, userId: null, ...employee },
              contract: { kind: "cdi" },
              diffMinutes: 0,
              shifts: [{ id: "1", date: days[0]! }],
            },
          ],
          unassigned: [],
          idleShifts: new Set(),
        },
        () => "Noa",
      ).map((p) => p.cle);
    expect(w({})).toEqual(["a-prevenir"]);
    expect(w({ email: "noa@exemple.test" })).toEqual([]);
    expect(w({ userId: "u" })).toEqual([]);
  });
});

describe("saisie d'un shift contrôlée avant l'enregistrement (tour 234)", () => {
  const v = (startTime: string, endTime: string, x: object = {}) => ({
    employeeId: "noa",
    date: "2027-03-03",
    startTime,
    endTime,
    pause: "",
    ...x,
  });
  it("durée, pause déduite, fin le lendemain", () => {
    expect(controleSaisie(v("10:00", "15:00", { pause: "30" }))).toEqual({ duree: "Durée : 4h30", points: [] });
    expect(controleSaisie(v("18:00", "01:00")).duree).toBe("Durée : 7h, fin le lendemain à 1h00");
    expect(controleSaisie(v("10:00", "")).duree).toBeNull();
  });
  it("début et fin inversés : dit, jamais bloqué", () => {
    expect(controleSaisie(v("18:00", "10:00")).points).toEqual(["16h d'affilée : vérifiez le début et la fin."]);
  });
  it("chevauchement, nuit de la veille comprise ; ni lui-même, ni un collègue, ni un shift qui suit", () => {
    const semaine = {
      shifts: [s("2027-03-03", "12:00", "15:00", "a"), s("2027-03-02", "20:00", "03:00", "b")],
      absences: [],
    };
    expect(controleSaisie(v("14:00", "18:00"), semaine).points).toEqual(["Chevauche son shift de 12h00 à 15h00."]);
    expect(controleSaisie(v("02:00", "05:00"), semaine).points).toEqual([
      "Chevauche son shift du 02/03 de 20h00 à 3h00.",
    ]);
    expect(controleSaisie(v("15:00", "18:00"), semaine).points).toEqual([]);
    expect(controleSaisie(v("14:00", "18:00", { id: "a" }), semaine).points).toEqual([]);
    expect(controleSaisie(v("14:00", "18:00", { employeeId: "lea" }), semaine).points).toEqual([]);
  });
  it("jour sans contrat en cours : dit dès le choix du jour", () => {
    const semaine = { shifts: [], absences: [], sansContrat: { noa: ["2027-03-03"] } };
    expect(controleSaisie(v("10:00", "15:00"), semaine).points).toEqual(["Aucun contrat en cours le 03/03."]);
    expect(controleSaisie(v("10:00", "15:00", { date: "2027-03-04" }), semaine).points).toEqual([]);
  });
  it("absence posée ce jour-là, dite avant même les heures", () => {
    const absences = [{ employeeId: "noa", date: "2027-03-03", kind: "conge_paye", part: "matin" }];
    const { points } = controleSaisie(v("", ""), { shifts: [], absences });
    expect(points).toHaveLength(1);
    expect(points[0]).toMatch(/ posé le 03\/03 \(matin\)\.$/);
  });
});
