import { describe, expect, it } from "vitest";
import {
  TOPICS,
  latestByTopic,
  proposedNextDue,
  topicOf,
  vigilanceConcerned,
  vigilanceState,
} from "@/lib/admin/registers";
import {
  ASSET_THRESHOLD_HT,
  days360,
  depreciationSchedule,
  dotationForYear,
  fiscalYearOf,
  leaseRemaining,
  netBookValueAt,
} from "@/lib/admin/assets";
import {
  HEADCOUNT_THRESHOLDS,
  RETENTION_RULES,
  buildDeadlines,
  deadlinesToIcs,
  dsnDayFor,
  thresholdStatus,
  type CalendarCompany,
} from "@/lib/admin/calendar";
import { checkConform, deltaText, weightVerdict } from "@/lib/quality/dish";
import { pickWaitlistMatch } from "@/lib/reservations/rules";
import { Money } from "@/lib/finance";

describe("registres : périodicités et échéances", () => {
  it("propose la prochaine échéance selon la périodicité sourcée, rien sans périodicité", () => {
    expect(proposedNextDue("exercice_incendie", "evacuation", "2026-08-31")).toBe("2027-02-28");
    expect(proposedNextDue("controle", "extincteurs", "2026-03-15")).toBe("2027-03-15");
    expect(proposedNextDue("vigilance", "urssaf", "2026-01-10")).toBe("2026-07-10");
    expect(proposedNextDue("epi", "chaussures", "2026-01-10")).toBeNull();
    expect(proposedNextDue("controle", "inconnu", "2026-01-10")).toBeNull();
  });
  it("toute périodicité proposée cite une source à valider", () => {
    for (const list of Object.values(TOPICS))
      for (const t of list) if (t.months) expect(t.source).toMatch(/valider|Selon/);
    expect(topicOf("controle", "hotte")?.checklistCode).toBe("hotte");
  });
  it("dernière réalisation par type : la plus récente compte, un type attendu jamais fait est signalé", () => {
    const rows = latestByTopic(
      "exercice_incendie",
      [
        { topic: "evacuation", performedOn: "2026-01-10", nextDueOn: "2026-07-10" },
        { topic: "evacuation", performedOn: "2026-06-20", nextDueOn: "2026-12-20" },
      ],
      ["evacuation", "consignes"],
      "2026-12-01",
    );
    expect(rows.find((r) => r.topic === "evacuation")).toMatchObject({
      state: "soon",
      days: 19,
      last: { performedOn: "2026-06-20" },
    });
    expect(rows.find((r) => r.topic === "consignes")).toMatchObject({ state: "never", last: null });
    expect(
      latestByTopic(
        "controle",
        [{ topic: "gaz", performedOn: "2025-01-01", nextDueOn: "2026-01-01" }],
        [],
        "2026-12-01",
      )[0]!.state,
    ).toBe("expired");
  });
  it("vigilance : seuil de 5 000 € HT inclus, attestation de 6 mois", () => {
    expect(vigilanceConcerned("4999.99")).toBe(false);
    expect(vigilanceConcerned("5000.00")).toBe(true);
    expect(vigilanceState(null, "2026-12-01").state).toBe("manquante");
    expect(vigilanceState({ performedOn: "2026-05-01", nextDueOn: null }, "2026-12-01").state).toBe("echue");
    expect(vigilanceState({ performedOn: "2026-06-15", nextDueOn: "2026-12-15" }, "2026-12-01").state).toBe("bientot");
    expect(vigilanceState({ performedOn: "2026-11-15", nextDueOn: "2027-05-15" }, "2026-12-01").state).toBe("a_jour");
  });
});

describe("immobilisations : amortissement linéaire indicatif", () => {
  it("jours en base 30/360, exercice selon le mois de clôture", () => {
    expect(days360("2026-01-01", "2026-12-31")).toBe(360);
    expect(days360("2026-07-01", "2026-12-31")).toBe(180);
    expect(days360("2026-02-01", "2026-02-28")).toBe(30);
    expect(fiscalYearOf("2026-08-15", 12)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(fiscalYearOf("2026-08-15", 6)).toEqual({ from: "2026-07-01", to: "2027-06-30" });
    expect(fiscalYearOf("2026-03-31", 3)).toEqual({ from: "2025-04-01", to: "2026-03-31" });
  });
  it("prorata la première année, total amorti égal au coût, au centime", () => {
    const a = { acquiredOn: "2026-07-01", amountHt: "10000", usefulLifeMonths: 60 };
    const plan = depreciationSchedule(a);
    expect(plan[0]).toMatchObject({
      from: "2026-07-01",
      to: "2026-12-31",
      dotation: "1000.00",
      netBookValue: "9000.00",
    });
    expect(plan[1]!.dotation).toBe("2000.00");
    expect(plan.at(-1)).toMatchObject({ to: "2031-06-30", netBookValue: "0.00", cumulated: "10000.00" });
    expect(plan).toHaveLength(6);
    const odd = depreciationSchedule({ acquiredOn: "2026-03-17", amountHt: "1234.57", usefulLifeMonths: 36 });
    expect(Money.sum(odd.map((r) => Money.of(r.dotation))).toFixed()).toBe("1234.57");
    expect(odd.at(-1)!.netBookValue).toBe("0.00");
  });
  it("valeur nette à une date, dotation de l'exercice, sortie anticipée", () => {
    const a = { acquiredOn: "2026-01-01", amountHt: "3600", usefulLifeMonths: 36 };
    expect(netBookValueAt(a, "2026-12-31")).toBe("2400.00");
    expect(netBookValueAt(a, "2030-01-01")).toBe("0.00");
    expect(dotationForYear(a, "2027-05-01")).toBe("1200.00");
    expect(depreciationSchedule({ ...a, disposedOn: "2027-06-30" })).toHaveLength(2);
  });
  it("crédit-bail : loyers restants et option d'achat", () => {
    const l = { acquiredOn: "2026-01-15", leaseMonthlyHt: "250", leaseEndOn: "2028-01-14", leaseResidualHt: "100" };
    expect(leaseRemaining(l, "2026-01-15")).toMatchObject({ months: 24, remainingHt: "6100.00", ended: false });
    expect(leaseRemaining(l, "2027-12-20").months).toBe(1);
    expect(leaseRemaining(l, "2028-02-01")).toMatchObject({ months: 0, ended: true });
  });
  it("seuil de 500 € HT pour proposer une facture", () => {
    expect(ASSET_THRESHOLD_HT).toBe("500");
  });
});

describe("calendrier fiscal et social", () => {
  const company = (over: Partial<CalendarCompany> = {}): CalendarCompany => ({
    id: "c1",
    name: "Soleil SAS",
    settings: { fiscalYearEndMonth: 12, corporateTax: true, dsnDay: null },
    headcount: 8,
    employed: 8,
    establishments: [{ id: "e1", name: "Brasserie", vatRegime: "monthly", vatDueDay: 19 }],
    ...over,
  });
  it("TVA mensuelle, DSN le 15 sous 50 salariés, acomptes d'IS, CFE, liasse", () => {
    const { deadlines, missing } = buildDeadlines([company()], "2026-12-01", "2027-06-01");
    expect(missing).toEqual([]);
    const at = (k: string) => deadlines.filter((d) => d.kind === k).map((d) => d.date);
    expect(at("tva")).toEqual(["2026-12-19", "2027-01-19", "2027-02-19", "2027-03-19", "2027-04-19", "2027-05-19"]);
    expect(at("social")[0]).toBe("2026-12-15");
    expect(at("social")).toHaveLength(6);
    expect(at("impot_societes")).toEqual(["2026-12-15", "2027-03-15", "2027-05-15"]);
    expect(at("cfe")).toEqual(["2026-12-15"]);
    expect(at("liasse")).toEqual(["2027-05-15"]);
    expect(deadlines.map((d) => d.date)).toEqual([...deadlines.map((d) => d.date)].sort());
  });
  it("DSN le 5 à partir de 50 salariés ou si réglée ; aucune DSN sans salarié", () => {
    expect(dsnDayFor(company({ headcount: 50 }))).toBe(5);
    expect(
      dsnDayFor(company({ headcount: 3, settings: { fiscalYearEndMonth: 12, corporateTax: true, dsnDay: 5 } })),
    ).toBe(5);
    expect(
      buildDeadlines([company({ headcount: 0, employed: 0 })], "2026-12-01", "2027-03-01").deadlines.some(
        (d) => d.kind === "social",
      ),
    ).toBe(false);
    // Un seul apprenti : hors des seuils d'effectif, mais sa paie est déclarée (C02-254).
    const apprenti = buildDeadlines([company({ headcount: 0, employed: 1 })], "2026-12-01", "2027-03-01").deadlines;
    expect(apprenti.find((d) => d.kind === "social")).toMatchObject({
      date: "2026-12-15",
      detail: expect.stringContaining("1 salarié sous contrat"),
    });
  });
  it("réglages absents : signalés, jamais inventés", () => {
    const { deadlines, missing } = buildDeadlines(
      [
        company({
          settings: null,
          establishments: [{ id: "e1", name: "Brasserie", vatRegime: null, vatDueDay: null }],
        }),
      ],
      "2026-12-01",
      "2027-12-01",
    );
    expect(missing.map((m) => m.what)).toEqual([
      "Brasserie : régime et jour d'échéance de la TVA",
      "Soleil SAS : mois de clôture de l'exercice",
      "Soleil SAS : soumise ou non à l'impôt sur les sociétés",
    ]);
    expect(deadlines.some((d) => d.kind === "tva" || d.kind === "impot_societes" || d.kind === "liasse")).toBe(false);
    expect(deadlines.every((d) => d.source.length > 10)).toBe(true);
  });
  it("exercice clos en juin : acomptes en septembre, décembre, mars, juin ; liasse dans les 3 mois", () => {
    const { deadlines } = buildDeadlines(
      [company({ settings: { fiscalYearEndMonth: 6, corporateTax: true, dsnDay: null } })],
      "2026-07-01",
      "2027-10-31",
    );
    expect(deadlines.filter((d) => d.kind === "impot_societes").map((d) => d.date)).toEqual([
      "2026-09-15",
      "2026-10-15",
      "2026-12-15",
      "2027-03-15",
      "2027-06-15",
      "2027-09-15",
      "2027-10-15",
    ]);
    expect(deadlines.filter((d) => d.kind === "liasse").map((d) => d.date)).toEqual(["2026-09-30", "2027-09-30"]);
  });
  it("seuils d'effectif : atteint, proche, non atteint", () => {
    const st = thresholdStatus(10);
    expect(st.find((t) => t.code === "cse")!.state).toBe("proche");
    expect(st.find((t) => t.code === "reglement_interieur")!.state).toBe("non_atteint");
    expect(thresholdStatus(52).find((t) => t.code === "reglement_interieur")!.state).toBe("atteint");
    expect(HEADCOUNT_THRESHOLDS.every((t) => /valider|R133/.test(t.source))).toBe(true);
    expect(RETENTION_RULES.find((r) => r.code === "comptables")!.years).toBe(10);
  });
  it("fichier .ics valide : un événement par échéance, rappel 3 jours avant, lignes pliées", () => {
    const { deadlines } = buildDeadlines([company()], "2026-12-01", "2027-01-31");
    const ics = deadlinesToIcs(deadlines, new Date("2026-12-01T10:00:00Z"));
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(deadlines.length);
    expect(ics).toContain("DTSTART;VALUE=DATE:20261219");
    expect(ics).toContain("TRIGGER:-P3D");
    expect(ics.split("\r\n").every((l) => l.length <= 75)).toBe(true);
  });
});

describe("contrôle qualité par plat", () => {
  it("grammage dans la tolérance, en entiers", () => {
    expect(weightVerdict(315, 300, null)).toMatchObject({ verdict: "conforme", deltaG: 15, deltaPermille: 50 });
    expect(weightVerdict(316, 300, null).verdict).toBe("trop_lourd");
    expect(weightVerdict(270, 300, 10).verdict).toBe("conforme");
    expect(weightVerdict(269, 300, 10).verdict).toBe("trop_leger");
    expect(weightVerdict(null, 300, null).verdict).toBe("non_pese");
    expect(weightVerdict(300, null, null).verdict).toBe("sans_cible");
    expect(deltaText(-12, -40)).toBe("−12 g (−4,0 %)");
  });
  it("conforme seulement si dressage et température vont, et le grammage s'il est mesuré", () => {
    expect(checkConform({ verdict: "conforme", platingOk: true, temperatureOk: null })).toBe(true);
    expect(checkConform({ verdict: "trop_leger", platingOk: true, temperatureOk: true })).toBe(false);
    expect(checkConform({ verdict: "sans_cible", platingOk: false, temperatureOk: true })).toBe(false);
    expect(checkConform({ verdict: "non_pese", platingOk: true, temperatureOk: false })).toBe(false);
  });
});

describe("liste d'attente", () => {
  const e = (
    name: string,
    o: Partial<{ status: string; timeFrom: string; timeTo: string; covers: number; at: number }> = {},
  ) => ({
    name,
    status: o.status ?? "en_attente",
    day: "2027-03-12",
    timeFrom: o.timeFrom ?? "19:00",
    timeTo: o.timeTo ?? "21:00",
    covers: o.covers ?? 2,
    createdAt: new Date(1_000 + (o.at ?? 0)),
  });
  it("premier inscrit qui convient (heure dans sa plage, couverts suffisants)", () => {
    const list = [
      e("Trop tard", { timeFrom: "21:00", timeTo: "22:00", at: 1 }),
      e("Trop nombreux", { covers: 6, at: 2 }),
      e("Deuxième", { at: 4 }),
      e("Premier", { at: 3 }),
      e("Déjà prévenu", { status: "proposee", at: 0 }),
    ];
    expect(pickWaitlistMatch(list, { day: "2027-03-12", time: "20:00", covers: 4 })?.name).toBe("Premier");
    expect(pickWaitlistMatch(list, { day: "2027-03-13", time: "20:00", covers: 4 })).toBeNull();
    expect(pickWaitlistMatch(list, { day: "2027-03-12", time: "20:00", covers: 1 })).toBeNull();
  });
});
