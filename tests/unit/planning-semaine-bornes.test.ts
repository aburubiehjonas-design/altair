import { describe, expect, it } from "vitest";
import { checkEmployeeWeek, dailyMaxMinutes, type PlannedAbsence, type WeekCheckOptions } from "@/lib/team/planning";

/** Tour 160 : contrôles d'une semaine, du lundi 7 au dimanche 13 décembre 2026, à la minute près. */
const LUNDI = "2026-12-07";
let n = 0;
const s = (jour: string, startTime: string, endTime: string, breakMinutes = 0) => ({
  id: `s${n++}`,
  employeeId: "a",
  team: "Salle",
  date: `2026-12-${jour}`,
  startTime,
  endTime,
  breakMinutes,
});
type Service = ReturnType<typeof s>;
const abs = (jour: string, kind: string, part = "journee"): PlannedAbsence => ({
  employeeId: "a",
  date: `2026-12-${jour}`,
  kind,
  part,
});
const alertes = (services: Service[], opts: WeekCheckOptions = {}, absences: PlannedAbsence[] = [], lundi = LUNDI) =>
  checkEmployeeWeek("a", "Salle", lundi, services, absences, opts);
const textes = (...x: Parameters<typeof alertes>) => alertes(...x).map((a) => a.message);
/** Un service de tant de minutes de travail dès 9 h, avec sa pause. */
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const jour = (j: string, minutes: number, pause = 30) => s(j, "09:00", hhmm(540 + minutes + pause), pause);
const SEMAINE = ["07", "08", "09", "10", "11"];

describe("durées maximales", () => {
  it("par jour selon l'équipe", () => {
    expect(["Veilleur", "Réception", "Bureau", "Cuisine", "Salle"].map(dailyMaxMinutes)).toEqual([
      720, 720, 600, 660, 690,
    ]);
  });
  it("11 h 30 en salle : juste à la limite, puis une minute de trop", () => {
    expect(textes([jour("08", 690)])).toEqual([]);
    expect(alertes([jour("08", 691)])).toEqual([
      {
        employeeId: "a",
        date: "2026-12-08",
        level: "danger",
        message: "11h31 le 08/12 : 11h30 maximum par jour",
        rule: "jour_max",
      },
    ]);
    // Deux services le même jour s'additionnent ; un dirigeant et un forfait en jours n'ont pas de limite d'heures.
    expect(textes([s("08", "08:00", "13:45"), s("08", "15:14", "21:00")])).toEqual([
      "11h31 le 08/12 : 11h30 maximum par jour",
    ]);
    for (const regime of ["jours", "dirigeant"] as const) expect(textes([jour("08", 691)], { regime })).toEqual([]);
  });
  it("48 h dans la semaine", () => {
    const lourde = (dernier: number) => [...SEMAINE.slice(0, 4).map((j) => jour(j, 576)), jour("11", dernier)];
    expect(textes(lourde(576))).toEqual([]);
    expect(textes(lourde(577))).toEqual(["48h01 planifiées : 48 h maximum par semaine"]);
  });
});

describe("repos", () => {
  it("11 h entre deux jours, veille et lundi suivant compris", () => {
    expect(textes([s("07", "17:00", "22:00"), s("08", "09:00", "14:00")])).toEqual([]);
    const court = "Repos de 10h59 avant le 08/12 : 11 h minimum";
    expect(textes([s("08", "08:59", "14:00"), s("07", "17:00", "22:00")])).toEqual([court]);
    expect(textes([s("06", "17:00", "22:00"), s("07", "08:00", "13:00")])).toEqual([
      "Repos de 10h avant le 07/12 : 11 h minimum",
    ]);
    expect(textes([s("13", "17:00", "22:00"), s("14", "08:00", "13:00")])).toEqual([
      "Repos de 10h avant le 14/12 : 11 h minimum",
    ]);
    expect(textes([s("07", "17:00", "22:00"), s("08", "08:59", "14:00")], { regime: "dirigeant" })).toEqual([]);
  });
  it("services collés : ni chevauchement ni repos ; une minute commune : chevauchement", () => {
    expect(textes([s("08", "09:00", "12:00"), s("08", "12:00", "14:59")])).toEqual([]);
    // Deux services collés font un seul travail d'affilée : la pause est due dès 6 h.
    expect(textes([s("08", "09:00", "12:00"), s("08", "12:00", "15:00")])).toEqual([
      "Shift de 6h le 08/12 : pause de 20 min dès 6 h (C. trav. L3121-16)",
    ]);
    expect(textes([s("08", "09:00", "12:00"), s("08", "11:59", "14:59")])).toEqual([
      "Deux shifts se chevauchent le 08/12",
    ]);
    // Le lundi suivant se contrôle dans sa propre semaine.
    expect(textes([s("14", "09:00", "12:00"), s("14", "11:00", "15:00")])).toEqual([]);
  });
  it("35 h d'affilée dans la semaine, le lundi suivant supposé pareil", () => {
    const six = (fin: string) => [...SEMAINE.map((j) => s(j, "09:00", "14:00")), s("12", "17:00", fin)];
    const unJour = "1 jour de repos dans la semaine : 2 prévus par la convention HCR";
    expect(textes(six("22:00"))).toEqual([unJour]);
    expect(textes(six("22:01"))).toEqual([
      "Plus long repos de la semaine : 34h59 d'affilée ; 35 h minimum (24 h + 11 h, C. trav. L3132-2)",
      unJour,
    ]);
    expect(textes(six("22:01"), { regime: "dirigeant" })).toEqual([]);
    expect(textes(SEMAINE.map((j) => s(j, "09:00", "14:00")))).toEqual([]);
    expect(textes([])).toEqual([]);
  });
  it("amplitude de 13 h dans la journée, sur deux services", () => {
    expect(textes([s("08", "09:00", "12:00"), s("08", "19:00", "22:00")])).toEqual([]);
    const trop = [s("08", "09:00", "12:00"), s("08", "19:00", "22:01")];
    expect(textes(trop)).toEqual(["Amplitude de 13h01 le 08/12 : 13 h au plus pour garder 11 h de repos"]);
    expect(textes(trop, { regime: "dirigeant" })).toEqual([]);
  });
});

describe("temps partiel et stage", () => {
  const partiel = (...services: Service[]) => textes(services, { partTime: true });
  it("une coupure, 5 h au plus, 3 h de travail de chaque côté au-delà de 2 h", () => {
    expect(partiel(s("08", "09:00", "12:00"), s("08", "17:00", "20:00"))).toEqual([]);
    expect(partiel(s("08", "09:00", "12:00"), s("08", "17:01", "20:01"))).toEqual([
      "Temps partiel le 08/12 : coupure de 5h01 ; 5 h au plus",
    ]);
    expect(partiel(s("08", "10:00", "12:00"), s("08", "14:00", "16:00"))).toEqual([]);
    expect(partiel(s("08", "09:00", "12:00"), s("08", "14:01", "17:00"))).toEqual([
      "Temps partiel le 08/12 : coupure de 2h01 ; au-delà de 2 h, au moins 3 h de travail avant et après",
    ]);
    expect(partiel(s("08", "09:00", "11:00"), s("08", "12:00", "14:00"), s("08", "15:00", "17:00"))).toEqual([
      "Temps partiel le 08/12 : 2 coupures ; une seule par jour",
    ]);
  });
  it("2 h d'affilée au moins, deux services collés n'en font qu'un", () => {
    const court = ["Temps partiel le 08/12 : moins de 2 h de travail d'affilée dans la journée"];
    expect(partiel(s("08", "10:00", "11:59"))).toEqual(court);
    expect(partiel(s("08", "10:00", "11:00"), s("08", "12:00", "14:00"))).toEqual([]);
    expect(partiel(s("08", "10:00", "11:00"), s("08", "11:00", "12:00"))).toEqual([]);
    expect(textes([s("08", "10:00", "11:59")])).toEqual([]);
    expect(textes([s("08", "10:00", "11:59")], { partTime: true, regime: "stage" })).toEqual([]);
  });
  it("heures en plus d'un contrat de 24 h : dixième (2 h 24), tiers (8 h), jamais 35 h", () => {
    const avec = (minutes: number, contractMinutes = 1440) =>
      textes([...SEMAINE.slice(0, 4).map((j) => jour(j, 360)), jour("11", minutes - 1440)], { contractMinutes });
    expect(avec(1440 + 144)).toEqual([]);
    expect(avec(1440 + 145)).toEqual([
      "2h25 complémentaires pour 24h au contrat : plus du dixième, payées 25 % de plus et seulement si le contrat le prévoit",
    ]);
    expect(avec(1440 + 480)[0]).toContain("8h complémentaires pour 24h au contrat : plus du dixième");
    expect(avec(1440 + 481)[0]).toContain("8h01 complémentaires pour 24h au contrat : plus du tiers");
    // Contrat de 30 h : 34 h 59 dépasse le dixième, 35 h est interdit.
    expect(avec(2099, 1800)[0]).toContain("plus du dixième");
    expect(avec(2100, 1800)).toEqual([
      "35h planifiées pour un temps partiel de 30h : un temps partiel ne peut pas atteindre 35 h (L3123-9)",
    ]);
    // Temps plein, contrat sans durée, dirigeant : rien.
    expect(avec(2110, 2100)).toEqual([]);
    expect(avec(2110, 0)).toEqual([]);
  });
  it("un stage s'arrête à la durée de sa convention, 35 h sinon", () => {
    const stage = (minutes: number, contractMinutes?: number) =>
      textes([...SEMAINE.slice(0, 4).map((j) => jour(j, 420)), jour("11", minutes - 1680)], {
        regime: "stage",
        contractMinutes,
      });
    expect(stage(2100)).toEqual([]);
    expect(stage(2101)).toEqual([
      "35h01 planifiées pour un stage de 35h : un stagiaire ne fait pas d'heures supplémentaires",
    ]);
    expect(stage(1801, 1800)[0]).toContain("30h01 planifiées pour un stage de 30h");
    expect(stage(1800, 1800)).toEqual([]);
    expect(stage(2101, 2400)[0]).toContain("pour un stage de 35h");
    // 48 h : encore le message du stage ; au-delà, celui de la durée maximale suffit.
    const plein = (dernier: number) =>
      textes([...SEMAINE.slice(0, 4).map((j) => jour(j, 576)), jour("11", dernier)], { regime: "stage" });
    expect(plein(576)[0]).toContain("48h planifiées pour un stage de 35h");
    expect(plein(577)).toEqual(["48h01 planifiées : 48 h maximum par semaine"]);
  });
});

describe("disponibilités, titre de travail, absences", () => {
  it("créneau déclaré le mardi, tenu ou dépassé d'une minute, même après minuit", () => {
    const mardi = (startTime: string, endTime: string, de: string, a: string, status = "creneau") =>
      textes([s("08", startTime, endTime, 30)], {
        availability: [{ weekday: 2, status, fromTime: de, toTime: a, note: "école" }],
      });
    expect(mardi("10:00", "18:00", "10:00", "18:00")).toEqual([]);
    const hors = "Shift le 08/12 hors du créneau déclaré (10:00–18:00)";
    expect(mardi("09:59", "18:00", "10:00", "18:00")).toEqual([hors]);
    expect(mardi("10:00", "18:01", "10:00", "18:00")).toEqual([hors]);
    expect(mardi("18:00", "02:00", "18:00", "02:00")).toEqual([]);
    expect(mardi("18:00", "02:01", "18:00", "02:00")).toHaveLength(1);
    expect(mardi("09:00", "12:00", "10:00", "18:00", "disponible")).toEqual([]);
    expect(mardi("09:00", "12:00", "10:00", "18:00", "indisponible")).toEqual([
      "Shift le 08/12 : jour déclaré indisponible (école)",
    ]);
  });
  it("deux services dont un seul hors du créneau ; créneau incomplet : rien à comparer", () => {
    const deux = [s("08", "10:00", "13:00"), s("08", "15:00", "19:00")];
    const avec = (toTime: string | null) =>
      textes(deux, { availability: [{ weekday: 2, status: "creneau", fromTime: "10:00", toTime }] });
    expect(avec("18:00")).toHaveLength(1);
    expect(avec("19:00")).toEqual([]);
    expect(avec(null)).toEqual([]);
  });
  it("titre valable jusqu'au 8 compris ; attendu mais inconnu : dès le premier service", () => {
    const deux = [s("08", "09:00", "14:00"), s("09", "09:00", "14:00")];
    const le = (workPermitExpiry: string | null) => alertes(deux, { workPermitExpiry }).map((a) => a.date);
    expect(le("2026-12-08")).toEqual(["2026-12-09"]);
    expect(le("2026-12-09")).toEqual([]);
    expect(le("")).toEqual(["2026-12-08"]);
    expect(le(null)).toEqual([]);
  });
  it("demi-journée à vérifier, journée entière ou deux moitiés : interdit", () => {
    const mardi = [s("08", "09:00", "14:00")];
    expect(textes(mardi, {}, [abs("08", "maladie", "matin")])).toEqual([
      "Shift le 08/12 et arrêt maladie (matin) : vérifiez que les horaires ne se recouvrent pas",
    ]);
    expect(textes(mardi, {}, [abs("08", "maladie", "apres_midi")])[0]).toContain("(après-midi)");
    expect(textes(mardi, {}, [abs("08", "maladie")])).toEqual(["Shift planifié le 08/12 malgré : Arrêt maladie"]);
    expect(textes(mardi, {}, [abs("08", "maladie", "matin"), abs("08", "formation", "apres_midi")])).toEqual([
      "Shift planifié le 08/12 malgré : Arrêt maladie",
      "Shift planifié le 08/12 malgré : Formation",
    ]);
    const deuxJours = [...mardi, s("10", "09:00", "14:00")];
    expect(textes(deuxJours, {}, [abs("08", "maladie", "matin")])).toHaveLength(1);
    expect(textes(deuxJours, {}, [abs("08", "maladie")])).toHaveLength(1);
    const autre = { ...abs("08", "maladie"), employeeId: "b" };
    expect(textes(mardi, {}, [abs("09", "maladie"), abs("15", "maladie"), autre])).toEqual([]);
  });
  it("service laissé pendant une absence : signalé, sans compter dans les heures", () => {
    const long = jour("08", 720);
    expect(textes([long], { idle: new Set([long.id]) }, [abs("08", "maladie")])).toEqual([
      "Shift planifié le 08/12 malgré : Arrêt maladie",
    ]);
  });
});

describe("pauses, nuit et moyenne sur 12 semaines", () => {
  it("20 minutes de pause dès 6 h", () => {
    expect(textes([s("08", "09:00", "14:59")])).toEqual([]);
    expect(textes([s("08", "09:00", "15:00", 20)])).toEqual([]);
    expect(textes([s("08", "09:00", "15:00", 19)])).toEqual([
      "Shift de 6h le 08/12 : pause de 20 min dès 6 h (C. trav. L3121-16)",
    ]);
  });
  const nuit = (j: string, fin: string) => s(j, "20:00", fin);
  it("travailleur de nuit : deux fois 3 h entre 22 h et 7 h", () => {
    const message = "Travailleur de nuit (3 h entre 22 h et 7 h, 2 fois)";
    expect(textes([nuit("08", "01:00"), nuit("10", "01:00")])[0]).toContain(message);
    expect(textes([nuit("08", "01:00"), nuit("10", "00:59")])).toEqual([]);
  });
  it("46 h en moyenne, 44 h la nuit ; seules les 11 dernières semaines et celle-ci", () => {
    const moyenne = (avant: number[], cette = 5) =>
      textes([s("08", "09:00", hhmm(540 + cette))], { previousWeeksMinutes: avant });
    const onze = (m: number) => Array.from({ length: 11 }, () => m);
    // 12 × 2 760 = 33 120 min. 11 × 3 010 = 33 110, plus 10 : la moyenne tombe juste sur 46 h.
    expect(moyenne(onze(3010), 10)).toEqual([]);
    expect(moyenne(onze(3010), 15)).toEqual([]);
    expect(moyenne(onze(3010), 16)).toEqual([
      "46h01 en moyenne sur 12 semaines : 46 h maximum (HCR avenant 19 art. 4)",
    ]);
    expect(moyenne([9999, ...onze(3010)], 10)).toEqual([]);
    expect(moyenne(onze(3010).slice(1), 299)).toEqual([]);
    expect(textes([], { previousWeeksMinutes: onze(4000) })).toEqual([]);
    expect(textes([s("08", "09:00", "10:00")], { previousWeeksMinutes: onze(4000), regime: "jours" })).toEqual([]);
    // Nuit : 12 × 2 640 = 31 680 ; 11 × 2 820 = 31 020, plus 660 (10 h et 1 h).
    const veilleur = (fin: string) =>
      textes([s("08", "20:00", "01:00"), s("10", "19:00", fin, 30)], { previousWeeksMinutes: onze(2820) });
    expect(veilleur("01:30")).toHaveLength(1);
    expect(veilleur("01:37")[1]).toBe(
      "44h01 en moyenne sur 12 semaines : 44 h maximum pour un travailleur de nuit (HCR art. 12)",
    );
  });
});

describe("moins de 18 ans", () => {
  const AGE_16 = "2010-06-01",
    AGE_15 = "2011-06-01";
  const mineur = (services: Service[], birthDate = AGE_16) => textes(services, { birthDate });
  it("8 h par jour à 16 ans, 7 h avant", () => {
    expect(mineur([jour("08", 480)])).toEqual([]);
    expect(mineur([jour("08", 481)])).toEqual([
      "8h01 le 08/12 : 8h maximum par jour pour un mineur (C. trav. L3162-1)",
    ]);
    expect(mineur([jour("08", 420)], AGE_15)).toEqual([]);
    expect(mineur([jour("08", 421)], AGE_15)[0]).toContain("7h01 le 08/12 : 7h maximum");
  });
  it("12 h de repos à 16 ans, 14 h avant, et une amplitude réduite d'autant", () => {
    const fin20 = s("07", "17:00", "20:00");
    expect(mineur([fin20, s("08", "08:00", "12:00")])).toEqual([]);
    expect(mineur([fin20, s("08", "07:59", "12:00")])).toEqual([
      "Repos de 11h59 avant le 08/12 : 12 h minimum pour un mineur (C. trav. L3164-1)",
    ]);
    expect(mineur([fin20, s("08", "10:00", "12:00")], AGE_15)).toEqual([]);
    expect(mineur([fin20, s("08", "09:59", "12:00")], AGE_15)).toHaveLength(1);
    expect(mineur([s("08", "09:00", "11:00"), s("08", "19:00", "21:00")])).toEqual([]);
    expect(mineur([s("08", "08:59", "11:00"), s("08", "19:00", "21:00")])).toEqual([
      "Amplitude de 12h01 le 08/12 : 12 h au plus pour garder 12 h de repos (mineur, C. trav. L3164-1)",
    ]);
  });
  it("30 minutes de pause au-delà de 4 h 30", () => {
    expect(mineur([s("08", "09:00", "13:30", 0)])).toEqual([]);
    expect(mineur([s("08", "09:00", "13:31", 30)])).toEqual([]);
    expect(mineur([s("08", "09:00", "13:31", 29)])).toEqual([
      "Shift de 4h31 le 08/12 : pause de 30 min dès 4h30 pour un mineur (C. trav. L3162-3)",
    ]);
  });
  it("après 22 h : dérogation jusqu'à 23 h 30 à 16 ans ; interdit dès 20 h avant", () => {
    expect(mineur([s("08", "19:00", "22:00")])).toEqual([]);
    expect(mineur([s("08", "19:30", "23:30")])[0]).toContain("Mineur après 22 h le 08/12 : jusqu'à 23h30 seulement");
    expect(mineur([s("08", "19:31", "23:31")])).toEqual([
      "Mineur la nuit le 08/12 : interdit de 22h à 6h (C. trav. L3163-2)",
    ]);
    expect(mineur([s("08", "05:59", "09:00")])).toHaveLength(1);
    expect(mineur([s("08", "17:00", "20:00")], AGE_15)).toEqual([]);
    expect(mineur([s("08", "17:00", "20:01")], AGE_15)).toEqual([
      "Mineur la nuit le 08/12 : interdit de 20h à 6h (C. trav. L3163-2)",
    ]);
  });
  it("35 h par semaine et deux jours de repos qui se suivent", () => {
    expect(mineur(SEMAINE.map((j) => jour(j, 420)))).toEqual([]);
    expect(mineur([...SEMAINE.slice(1).map((j) => jour(j, 420)), jour("07", 421)])).toEqual([
      "35h01 planifiées : 35 h maximum par semaine pour un mineur (C. trav. L3162-1)",
    ]);
    const jours = (...js: string[]) => mineur(js.map((j) => s(j, "09:00", "13:00")));
    expect(jours("07", "09", "10", "11", "13")).toEqual([
      "Mineur : 2 jours de repos consécutifs par semaine (C. trav. L3164-2)",
    ]);
    expect(jours("08", "09", "10", "11", "12")[0]).toContain("Mineur : repos le dimanche et le lundi");
    // Samedi, dimanche et lundi libres : samedi et dimanche se suivent.
    expect(jours("08", "09", "10", "11")).toEqual([]);
  });
  it("majeur en cours de semaine : la règle du jour même", () => {
    const deux = [jour("08", 500), jour("10", 500)];
    // 18 ans le 9 décembre : seul le mardi dépasse 8 h.
    expect(mineur(deux, "2008-12-09")).toEqual([
      "8h20 le 08/12 : 8h maximum par jour pour un mineur (C. trav. L3162-1)",
    ]);
  });
  it("jour férié et 1er mai", () => {
    const service = (date: string) => ({ ...s("08", "09:00", "13:00"), date });
    const noel = [service("2026-12-25")];
    expect(textes(noel, { birthDate: AGE_16 }, [], "2026-12-21")).toEqual([
      "Mineur un jour férié (Noël) : journée payée double pour un apprenti (HCR avenant 2 art. 11.3)",
    ]);
    expect(textes(noel, {}, [], "2026-12-21")).toEqual([]);
    const mai = ["Travail le 1er mai : payé double (C. trav. L3133-6)"];
    expect(textes([service("2026-05-01")], {}, [], "2026-04-27")).toEqual(mai);
    expect(textes([service("2026-05-01")], { birthDate: "2009-06-01" }, [], "2026-04-27")).toEqual(mai);
    // Service du 30 avril : seules ses heures après minuit tombent le 1er mai (tour 168).
    const veille = (endTime: string) => [{ ...s("08", "21:00", endTime), date: "2026-04-30" }];
    expect(textes(veille("02:00"), {}, [], "2026-04-27")).toEqual([
      "Service du 30 avril fini après minuit : 2h le 1er mai, payées double (C. trav. L3133-6)",
    ]);
    expect(textes(veille("00:00"), {}, [], "2026-04-27")).toEqual([]);
  });
});
