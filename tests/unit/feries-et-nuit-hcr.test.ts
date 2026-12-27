import { describe, expect, it } from "vitest";
import {
  employedSince,
  halvesText,
  hcrHolidays,
  holidayGapText,
  holidayYears,
  nightYear,
} from "@/lib/team/holiday-rights";
import { exitLeftText } from "@/lib/team/exit-left";
import { addDays, mondayOf } from "@/lib/team/planning";
import { watchItems, type WatchEmployee } from "@/lib/team/rh";

// Audit 360°, tour 87 (C02-229) : fériés dus et repos de nuit de la convention HCR. Données fictives.
const cdi = (startDate: string, over: object = {}) => ({
  kind: "cdi",
  startDate,
  endDate: null as string | null,
  weeklyHours: "39",
  ...over,
});
const H25 = hcrHolidays(2025).map((h) => h.date),
  H26 = hcrHolidays(2026).map((h) => h.date);
const weeks = (days: string[]) => new Set(days.map(mondayOf));
const years = (o: Partial<Parameters<typeof holidayYears>[0]> = {}) =>
  holidayYears({
    contracts: [cdi("2020-01-01")],
    absences: [],
    worked: new Set(),
    missed: new Set(),
    plannedWeeks: weeks([...H25, ...H26]),
    today: "2026-12-27",
    ...o,
  });
const day = (date: string, kind: string, part = "journee") => ({ date, kind, part });

describe("jours fériés HCR (art. 11)", () => {
  it("dix fériés, sans le 1er mai", () => {
    expect(H26).toHaveLength(10);
    expect(H26).not.toContain("2026-05-01");
  });
  it("un férié travaillé donne un jour ; une récupération le solde, une demi-journée compte pour moitié", () => {
    const worked = new Set([H26[7]!, H26[8]!]);
    expect(years({ worked }).current).toMatchObject({ worked: 2, dueHalves: 4 + 2 * 4 });
    const y = years({
      worked: new Set(H26.slice(0, 7)),
      absences: [day("2026-09-07", "recup_ferie"), day("2026-09-08", "recup_ferie", "matin")],
    }).current;
    expect(y).toMatchObject({ worked: 7, topUp: 0, takenHalves: 3, dueHalves: 11 });
  });
  it("six garantis : seulement les jours tombés sur un repos, une fois l'année finie", () => {
    const worked = new Set(H26.slice(0, 3)),
      off = H26.slice(3, 5).map((d) => day(d, "ferie"));
    expect(years({ worked, absences: off }).current).toMatchObject({ topUp: 1, dueHalves: 8 });
    // En cours d'année, seuls les fériés travaillés sont dus.
    expect(years({ worked, absences: off, today: "2026-11-10" }).current).toMatchObject({ topUp: null, dueHalves: 6 });
    // Arrêt maladie : pas compté comme un repos.
    const sick = H26.slice(0, 5).map((d) => day(d, "maladie"));
    expect(years({ absences: sick }).current).toMatchObject({ topUp: 1 });
  });
  it("semaine sans planning : donnée manquante, aucun jour garanti inventé", () => {
    const y = years({ plannedWeeks: weeks(H26.slice(1)) }).current;
    expect(y.days[0]!.state).toBe("inconnu");
    expect(y).toMatchObject({ topUp: null, dueHalves: 0, unknown: 1 });
    // Le titre ne dit plus « rien à rendre » quand des jours sont inconnus (CA02-94).
    expect(holidayGapText(y.unknown)).toBe("1 férié à vérifier, aucun planning cette semaine-là");
    expect(holidayGapText(10)).toBe("10 fériés à vérifier, aucun planning ces semaines-là");
    expect(holidayGapText(0)).toBeNull();
  });
  it("un an d'ancienneté, contrats enchaînés compris ; saisonnier, extra et dirigeant à part", () => {
    expect(years({ contracts: [cdi("2025-07-14")] }).current.days.map((d) => d.date)).toEqual(H26.slice(5));
    const chain = [cdi("2024-03-01", { kind: "cdd", endDate: "2025-12-31" }), cdi("2026-01-01")];
    expect(employedSince(chain, "2026-06-01")).toBe("2024-03-01");
    expect(years({ contracts: chain }).current.days).toHaveLength(10);
    const gap = [cdi("2024-03-01", { kind: "cdd", endDate: "2025-12-29" }), cdi("2026-01-01")];
    expect(employedSince(gap, "2026-06-01")).toBe("2026-01-01");
    for (const over of [{ kind: "extra" }, { kind: "dirigeant" }, { kind: "saisonnier" }, { cddReason: "saisonnier" }])
      expect(years({ contracts: [cdi("2020-01-01", over)] }).current.days).toEqual([]);
  });
  it("récupération posée avant le 30 juin : l'an dernier d'abord, le reste sur l'année", () => {
    const y = years({
      worked: new Set([...H25.slice(0, 6), H26[0]!]),
      absences: [
        ...["2025-06-16", "2025-09-15", "2025-09-16", "2025-09-17", "2025-09-18"].map((d) => day(d, "recup_ferie")),
        day("2026-02-10", "recup_ferie"),
        day("2026-02-11", "recup_ferie"),
      ],
      today: "2026-03-02",
    });
    expect(y.previous).toMatchObject({ takenHalves: 12, dueHalves: 0 });
    expect(y.current).toMatchObject({ takenHalves: 2, dueHalves: 0 });
    // Posée en juillet, elle ne solde plus l'an dernier.
    const late = years({ worked: new Set(H25.slice(0, 6)), absences: [day("2026-07-01", "recup_ferie")] });
    expect(late.previous.dueHalves).toBe(12);
  });
  it("service prévu mais salarié non venu : en absence, pas un repos dû", () =>
    expect(years({ missed: new Set([H26[2]!]) }).current.days[2]!.state).toBe("absent"));
  it("jours en français", () =>
    expect([1, 2, 3, 4].map(halvesText)).toEqual(["0,5 jour", "1 jour", "1,5 jour", "2 jours"]));
});

describe("travail de nuit HCR (art. 12)", () => {
  const nights = (from: string, n: number, perWeek: number, nightMin: number) =>
    Array.from({ length: n * 7 }, (_, i) => i)
      .filter((i) => i % 7 < 5)
      .map((i) => ({ date: addDays(from, i), minutes: 480, nightMin: i % 7 < perWeek ? nightMin : 0 }));
  const night = (days: ReturnType<typeof nights>, over: object = {}) =>
    nightYear({ days, contracts: [cdi("2020-01-01", over)], absences: [], today: "2026-12-27" });
  it("deux nuits de 3 h par semaine : 1 % de repos ; une seule, ou moins de 3 h : rien", () => {
    const y = night(nights("2026-01-05", 12, 2, 200), { startDate: "2026-01-05" });
    expect(y).toMatchObject({ nightMin: 4800, nightWorker: true, restMin: 48, flat: false });
    expect(night(nights("2026-01-05", 12, 1, 400))).toMatchObject({ nightWorker: false, restMin: 0 });
    expect(night(nights("2026-01-05", 12, 5, 179))).toMatchObject({ nightWorker: false, restMin: 0 });
  });
  it("un trimestre de nuit ne donne pas de repos aux autres trimestres, sauf 280 h dans l'année", () => {
    const days = [...nights("2026-01-05", 12, 2, 200), ...nights("2026-07-06", 12, 1, 200)];
    expect(night(days).quarters.map((q) => q.restMin)).toEqual([48, 0, 0, 0]);
    const y = night(nights("2026-01-05", 43, 1, 400));
    expect(y).toMatchObject({ nightMin: 17200, nightWorker: true });
    expect(y.quarters.every((q) => q.restMin > 0)).toBe(true);
  });
  it("2 jours forfaitaires : temps plein présent toute l'année", () => {
    const days = nights("2026-01-05", 12, 3, 240);
    expect(night(days).flat).toBe(true);
    expect(night(days, { weeklyHours: "24" }).flat).toBe(false);
    expect(night(days, { endDate: "2026-10-31" }).flat).toBe(false);
  });
});

it("À faire : un rappel groupé en janvier et en juin, muet le reste de l'année ou sans jour dû", () => {
  const who = (id: string, holidayDueHalves?: number) =>
    ({
      id,
      name: id,
      position: null,
      contract: { kind: "cdi", startDate: "2020-01-01", endDate: null, trialEndDate: null },
      hiredOn: "2020-01-01",
      dpaeMissing: false,
      dpaeHireDate: null,
      workPermitExpiry: null,
      workPermitPending: false,
      medicalVisitDate: null,
      medicalVisitNextDue: null,
      lastProfessionalReview: null,
      pendingSignatures: 0,
      cpPrevBalance: null,
      bankYearEnd: null,
      holidayDueHalves,
    }) as unknown as WatchEmployee;
  const seen = (today: string, list: WatchEmployee[]) =>
    watchItems(list, today, { sensitive: false, yearEndBank: false }).filter((x) => x.key === "feries-a-verifier");
  expect(seen("2027-01-04", [who("Ana", 3), who("Bob", 0)])).toMatchObject([
    { title: "Jours fériés de 2026 à vérifier", href: "/equipe/conges/Ana#feries" },
  ]);
  expect(seen("2027-06-15", [who("Ana", 3)])).toHaveLength(1);
  expect(seen("2027-02-01", [who("Ana", 3)])).toEqual([]);
  expect(seen("2027-01-04", [who("Bob", 0)])).toEqual([]);
});

it("départ : compteurs restants en clair (C02-232)", () => {
  const text = (o: Partial<Parameters<typeof exitLeftText>[0]>) =>
    exitLeftText({ cp: null, restMin: 0, holidayHalves: 0, holidayUnknown: 0, ...o });
  expect(text({ cp: { days: "12.50", toConfirm: false }, restMin: 90, holidayHalves: 4 })).toBe(
    "12,5 j de congés restants, 1 h 30 de repos compensateur, 2 jours de férié à compenser, sauf si déjà payés",
  );
  expect(text({ cp: { days: "-1.00", toConfirm: false } })).toBe("1 j de congés pris en trop");
  expect(text({ cp: { days: "70.00", toConfirm: true } })).toContain("à confirmer");
  expect(text({})).toBe("");
});
