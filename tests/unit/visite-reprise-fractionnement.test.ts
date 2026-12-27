import { describe, expect, it } from "vitest";
import { longLeaveMissing, splitLeave } from "@/lib/team/leave-split";
import { addDays } from "@/lib/team/planning";
import { returnVisitDue } from "@/lib/team/return-visit";
import { rhDeadlines } from "@/lib/team/rh-deadlines";
import { watchItems, type WatchEmployee } from "@/lib/team/rh";

// Audit 360°, tour 84 (C02-224, C02-225). Données fictives.
const days = (from: string, n: number, kind: string, part = "journee") =>
  Array.from({ length: n }, (_, i) => ({ date: addDays(from, i), kind, part }));

describe("visite de reprise (R4624-31)", () => {
  const due = (
    absences: ReturnType<typeof days>,
    today: string,
    o: { since?: string; lastVisit?: string; nextVisit?: string } = {},
  ) =>
    returnVisitDue(absences, {
      today,
      since: o.since ?? "2025-01-01",
      lastVisit: o.lastVisit ?? null,
      nextVisit: o.nextVisit ?? null,
    });
  it("maladie : à partir de 60 jours ; accident du travail : 30 jours ; maladie pro et maternité : toujours", () => {
    const after = (n: number, kind: string) => due(days("2026-09-01", n, kind), addDays("2026-09-01", n + 1));
    expect(after(59, "maladie")).toBeNull();
    expect(after(60, "maladie")).toEqual({ returnOn: "2026-10-31", before: "2026-11-08" });
    expect(after(59, "accident_trajet")).toBeNull();
    expect(after(29, "accident_travail")).toBeNull();
    expect(after(30, "accident_travail")?.returnOn).toBe("2026-10-01");
    expect(after(2, "maladie_pro")?.returnOn).toBe("2026-09-03");
    expect(after(20, "conge_maternite")?.returnOn).toBe("2026-09-21");
    expect(after(80, "conge_parental")).toBeNull();
  });
  it("repos de la semaine posés au milieu : une seule absence ; congés posés après : le retour attend", () => {
    const sick = days("2026-09-01", 60, "maladie").map((a, i) => (i % 7 > 4 ? { ...a, kind: "repos_hebdo" } : a));
    expect(due(sick, "2026-11-02")?.returnOn).toBe("2026-10-31");
    const thenLeave = [...days("2026-09-01", 60, "maladie"), ...days("2026-10-31", 14, "conge_paye")];
    expect(due(thenLeave, "2026-11-01")).toBeNull();
    expect(due(thenLeave, "2026-11-06")?.returnOn).toBe("2026-11-14");
  });
  it("rappelée 8 jours avant, éteinte par la visite, le rendez-vous pris ou la pré-reprise ; ancien contrat ignoré", () => {
    const sick = days("2026-09-01", 60, "maladie");
    expect(due(sick, "2026-10-22")).toBeNull();
    expect(due(sick, "2026-10-23")).not.toBeNull();
    expect(due(sick, "2027-02-01")).not.toBeNull();
    expect(due(sick, "2026-11-05", { lastVisit: "2026-11-03" })).toBeNull();
    expect(due(sick, "2026-11-05", { lastVisit: "2026-10-20" })).toBeNull();
    expect(due(sick, "2026-11-05", { lastVisit: "2026-08-20" })).not.toBeNull();
    expect(due(sick, "2026-11-01", { nextVisit: "2026-11-04" })).toBeNull();
    expect(due(sick, "2026-11-01", { nextVisit: "2027-06-04" })).not.toBeNull();
    expect(due(sick, "2026-12-01", { since: "2026-11-15" })).toBeNull();
  });
});

describe("jours de fractionnement (L3141-23)", () => {
  const split = (absences: ReturnType<typeof days>, today = "2027-05-03", unit: "ouvrables" | "ouvres" = "ouvrables") =>
    splitLeave({ absences, adjustments: [], unit, today });
  // Du lundi 03/08 au dimanche 16/08/2026 : 12 jours ouvrables.
  const summer = days("2026-08-03", 14, "conge_paye");
  it("2 jours à partir de 6, 1 jour de 3 à 5, rien en dessous", () => {
    expect(split([...summer, ...days("2027-02-01", 6, "conge_paye")])).toMatchObject({ extra: 2, winter: "6.00" });
    expect(split([...summer, ...days("2027-02-01", 5, "conge_paye")])?.extra).toBe(1);
    expect(split([...summer, ...days("2027-02-01", 2, "conge_paye")])).toBeNull();
  });
  it("moins de 12 jours de suite l'été : rien ; la 5e semaine ne compte pas", () => {
    const winter = days("2027-02-01", 6, "conge_paye");
    expect(split([...days("2026-08-03", 13, "conge_paye").slice(0, 11), ...winter])).toBeNull();
    expect(split([...days("2026-08-03", 28, "conge_paye"), ...winter])).toBeNull();
    expect(split([...days("2026-08-03", 21, "conge_paye"), ...days("2027-02-01", 14, "conge_paye")])?.winter).toBe(
      "6.00",
    );
  });
  it("jours ouvrés : deux semaines puis une semaine donnent 2 jours", () => {
    const week = (monday: string) => days(monday, 5, "conge_paye");
    const rest = (saturday: string) => days(saturday, 2, "repos_hebdo");
    const own = [...week("2026-08-03"), ...week("2026-08-10"), ...rest("2026-08-15"), ...week("2027-02-01")];
    expect(split(own, "2027-05-03", "ouvres")).toMatchObject({ extra: 2, winter: "6.00" });
  });
  it("saison : lue du 1er novembre au 31 octobre suivant ; éteinte par la reprise « Fractionnement »", () => {
    const own = [...summer, ...days("2026-11-02", 6, "conge_paye")];
    expect(split(own, "2026-10-31")).toBeNull();
    expect(split(own, "2026-11-01")?.extra).toBe(2);
    expect(split(own, "2027-10-31")?.extra).toBe(2);
    expect(split(own, "2027-11-01")).toBeNull();
    const adjustments = [{ date: "2027-05-02", counter: "cp_n", amount: "2.00", reason: "Jours de fractionnement" }];
    expect(splitLeave({ absences: own, adjustments, unit: "ouvrables", today: "2027-05-03" })).toBeNull();
  });
});

describe("deux semaines de suite l'été (L3141-19, C02-243)", () => {
  const missing = (
    absences: ReturnType<typeof days>,
    o: { today?: string; left?: string; unit?: "ouvrables" | "ouvres" } = {},
  ) =>
    longLeaveMissing({
      absences,
      today: o.today ?? "2026-09-01",
      left: o.left ?? "18.00",
      unit: o.unit ?? "ouvrables",
    });
  it("semaines séparées : rappelé ; deux semaines prises ou posées : rien", () => {
    const apart = [...days("2026-06-01", 7, "conge_paye"), ...days("2026-08-03", 7, "conge_paye")];
    expect(missing(apart)).toBe(true);
    expect(missing([...apart, ...days("2026-10-05", 14, "conge_paye")])).toBe(false);
    expect(missing([...days("2026-04-06", 14, "conge_paye")])).toBe(true);
  });
  it("d'août à octobre seulement, et s'il reste 12 jours ouvrables", () => {
    expect(missing([], { today: "2026-07-31" })).toBe(false);
    expect(missing([], { today: "2026-10-31" })).toBe(true);
    expect(missing([], { today: "2026-11-01" })).toBe(false);
    expect(missing([], { left: "11.99" })).toBe(false);
    expect(missing([], { left: "10.00", unit: "ouvres" })).toBe(true);
    expect(missing([], { left: "9.99", unit: "ouvres" })).toBe(false);
  });
});

describe("RH, À faire", () => {
  const emp: WatchEmployee = {
    id: "e1",
    name: "Léa Fictive",
    position: "Serveuse",
    contract: { kind: "cdi", startDate: "2025-01-01", endDate: null, trialEndDate: null },
    hiredOn: "2025-01-01",
    dpaeMissing: false,
    workPermitExpiry: null,
    medicalVisitDate: "2025-02-01",
    medicalVisitNextDue: null,
    pendingSignatures: 0,
    cpPrevBalance: "0.00",
    bankYearEnd: null,
    returnVisit: { returnOn: "2026-10-31", before: "2026-11-08" },
    splitDays: 2,
  };
  const items = (today: string, sensitive = true) => watchItems([emp], today, { sensitive, yearEndBank: false });
  it("à demander, puis en retard ; cachée sans le droit ; le rappel ne nomme personne", () => {
    expect(items("2026-11-08")[0]).toMatchObject({ key: "visite_reprise-e1", severity: "orange" });
    const late = items("2026-11-09");
    expect(late[0]).toMatchObject({ severity: "rouge", title: "Visite de reprise en retard" });
    expect(items("2026-11-09", false)).toEqual([]);
    const text = rhDeadlines(late, "2026-11-09").map((d) => d.text);
    expect(text).toEqual(["Une visite médicale de reprise est en retard"]);
  });
  it("congé principal : information l'été, à vérifier en octobre", () => {
    const of = (today: string) =>
      watchItems([{ ...emp, returnVisit: null, longLeaveMissing: true }], today, {
        sensitive: false,
        yearEndBank: false,
      })[0];
    expect(of("2026-08-10")).toMatchObject({ key: "conge-principal", severity: "bleu" });
    expect(of("2026-10-10")).toMatchObject({ severity: "orange", href: "/equipe/conges/e1" });
  });
  it("fractionnement : rappelé en mai seulement", () => {
    expect(items("2027-05-10", false).map((i) => i.key)).toEqual(["fractionnement"]);
    expect(items("2027-06-01", false)).toEqual([]);
  });
});
