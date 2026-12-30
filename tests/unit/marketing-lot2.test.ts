/** Audit Marketing lot 2 (v0.635) : baisse d'avis expliquée, rapport du mois, horaires Google → Facebook, score nourri par Google. */
import { describe, expect, it } from "vitest";
import { explainReviewTrend, lastMonths, readingComplete } from "@/lib/reputation/trend";
import {
  monthBounds,
  previousMonth,
  reportLines,
  reportMailText,
  type MonthlyReport,
} from "@/lib/marketing/monthly-report";
import { pageHoursFrom, pageHoursFromWeek } from "@/lib/services/marketing/social-page";
import { auditChecks, type SeoInput } from "@/lib/seo/rules";
import { DAYS, type WeekHours } from "@/lib/google/fiche-edit";

const ROWS = [
  { month: "2026-10", n: 295 },
  { month: "2026-11", n: 62 },
  { month: "2026-12", n: 36 },
];

describe("avis par mois (MKX-16)", () => {
  it("6 mois jusqu'au mois en cours, mois vides à 0, passage d'année", () => {
    expect(lastMonths("2026-02-10", [{ month: "2026-01", n: 3 }], 3)).toEqual([
      { month: "2025-12", n: 0 },
      { month: "2026-01", n: 3 },
      { month: "2026-02", n: 0 },
    ]);
  });
  it("lecture incomplète : la comparaison n'est pas fiable", () => {
    const t = explainReviewTrend("2026-12-19", ROWS, { googleTotal: 1200, inAltair: 1000, backfillDone: false });
    expect(t.complete).toBe(false);
    expect(t.message.replace(/\s/g, " ")).toContain("1 000 avis sur 1 200");
    expect(t.message).toContain("lecture des avis anciens en cours");
  });
  it("lecture complète et baisse : réelle, sans cause inventée", () => {
    const t = explainReviewTrend("2026-12-19", ROWS, { googleTotal: 1200, inAltair: 1200, backfillDone: true });
    expect(t.complete).toBe(true);
    expect(t.change).toBe(-79);
    expect(t.message).toContain("baisse de 79 % entre octobre et novembre est réelle");
    expect(t.message).toContain("ne connaît pas sa cause");
  });
  it("Google jamais lu : on ne sait pas", () => {
    expect(readingComplete({ googleTotal: null, inAltair: 5, backfillDone: false })).toBeNull();
    expect(
      explainReviewTrend("2026-12-19", ROWS, { googleTotal: null, inAltair: 5, backfillDone: false }).message,
    ).toContain("impossible de dire");
  });
});

describe("rapport du mois (MKX-14)", () => {
  it("mois précédent et bornes", () => {
    expect(previousMonth("2026-01")).toBe("2025-12");
    expect(monthBounds("2026-12")).toEqual({ from: "2026-12-01", to: "2027-01-01" });
  });
  const base: MonthlyReport = {
    establishment: "Le Jour",
    month: "2026-11",
    reviews: { count: 62, previous: 295, average: "4.6", replied: 60, low: 2, complete: true },
    fiche: null,
    ficheMissing: true,
    social: { published: 8, failed: 1 },
    customers: null,
  };
  it("mois pas encore complet chez Google : le dernier jour compté est écrit", () => {
    const fiche = { views: 900, calls: 12, directions: 30, website: 8, bookings: 0 };
    const lines = (until: string | null) =>
      reportLines({ ...base, ficheMissing: false, fiche: { ...fiche, until } })[1]!.lines;
    expect(lines("2026-11-28").join(" ")).toContain("jusqu'au 28/11");
    expect(lines(null).join(" ")).not.toContain("jusqu'au");
  });
  it("mois en cours : jamais comparé en pourcentage à un mois entier", () => {
    const line = (over: Partial<MonthlyReport>) => reportLines({ ...base, ...over })[0]!.lines[0];
    expect(line({ ongoing: true })).toBe("62 avis reçus (mois d'avant, en entier : 295)");
    expect(line({ ongoing: false })).toContain("-79 %");
  });
  it("donnée manquante écrite, jamais 0 inventé ; parties sans droit absentes", () => {
    const sec = reportLines(base);
    expect(sec.map((s) => s.title)).toEqual(["Avis", "Fiche Google", "Instagram et Facebook"]);
    expect(sec[0]!.lines[0]).toBe("62 avis reçus (-79 % par rapport au mois d'avant, 295)");
    expect(sec[0]!.lines[1]).toBe("Note moyenne du mois : 4,6 / 5");
    expect(sec[1]!.lines[0]).toContain("Donnée manquante");
    const mail = reportMailText(base, "https://altair.paris/marketing-aujourdhui/rapport?mois=2026-11", "Le Jour");
    expect(mail.subject).toBe("Marketing de novembre 2026 · Le Jour");
    expect(mail.text).toContain("Pour ne plus recevoir ce résumé");
  });
});

describe("horaires saisis une fois (MKX-12)", () => {
  const week = Object.fromEntries(DAYS.map((d) => [d, []])) as unknown as WeekHours;
  it("Google → clés de la page Facebook, deux plages au plus", () => {
    const w = {
      ...week,
      TUESDAY: [
        { open: "12:00", close: "14:30" },
        { open: "19:00", close: "22:30" },
      ],
    };
    expect(pageHoursFromWeek(w)).toEqual({
      tue_1_open: "12:00",
      tue_1_close: "14:30",
      tue_2_open: "19:00",
      tue_2_close: "22:30",
    });
    const three = {
      ...week,
      MONDAY: [
        { open: "08:00", close: "10:00" },
        { open: "12:00", close: "14:00" },
        { open: "19:00", close: "22:00" },
      ],
    };
    expect(() => pageHoursFromWeek(three)).toThrow("deux plages");
  });
});

describe("score de référencement nourri par la fiche Google (MKX-10)", () => {
  const input: SeoInput = {
    name: "Le Jour",
    addressLine: "1 rue",
    postalCode: "75011",
    city: "Paris",
    phone: null,
    website: null,
    email: null,
    description: null,
    cuisines: [],
    priceRange: null,
    menuUrl: null,
    links: {},
    keywords: [],
    hours: [],
    bookingUrl: null,
  };
  const ctx = { input, listings: [], reviewUrl: null, recentReviews: 0, repliedRecentReviews: 0 };
  const ok = (c: ReturnType<typeof auditChecks>, code: string) => c.find((x) => x.code === code)!.ok;
  it("téléphone, site et horaires présents sur Google comptent", () => {
    const before = auditChecks(ctx);
    expect([ok(before, "phone"), ok(before, "website"), ok(before, "hours")]).toEqual([false, false, false]);
    // « Ma fiche Google » ne fait qu'afficher les horaires : le conseil mène là où ils s'écrivent (C04-450).
    const heures = (googleLinked: boolean) => auditChecks({ ...ctx, googleLinked }).find((c) => c.code === "hours")!;
    expect(heures(true).advice).toContain("« Horaires sur Google »");
    expect(heures(true).href).toBeUndefined();
    expect(heures(false).href).toBe("/administration/connexions");
    const after = auditChecks({
      ...ctx,
      google: { phone: "01 23 45 67 89", website: "https://exemple.fr", description: null, hasHours: true },
    });
    expect([ok(after, "phone"), ok(after, "website"), ok(after, "hours")]).toEqual([true, true, true]);
  });
  it("ne dit pas qu'une information a changé quand aucun annuaire n'a jamais été vérifié (audit 360°, lot 25)", () => {
    const c = auditChecks(ctx).find((x) => x.code === "consistent")!;
    expect(c.ok).toBe(false);
    expect(c.advice).toContain("Aucun annuaire vérifié");
  });
});

describe("horaires de la page Facebook, comme une personne les écrit (tour 104)", () => {
  const midi = { mon_1_open: "12:00", mon_1_close: "14:30" };
  it("comprend les écritures courantes", () => {
    for (const t of ["12:00-14:30", "12h-14h30", "12h00 - 14h30", "12:00–14:30", "de 12h à 14h30", " 12H à 14H30 "])
      expect(pageHoursFrom({ mon: t }), t).toEqual(midi);
    for (const t of ["12:00-14:30 19:00-24:00", "12h-14h30 et 19h-0h", "12h à 14h30 / 19h à 24h"])
      expect(pageHoursFrom({ mon: t }), t).toEqual({ ...midi, mon_2_open: "19:00", mon_2_close: "00:00" });
    for (const t of ["", " ", "Fermé", "fermée", "-", "—"]) expect(pageHoursFrom({ mon: t }), t).toEqual({});
  });
  it("refuse ce qui n'est pas clair, avec la bonne raison", () => {
    for (const t of ["12 14", "112:00-14:00", "12:00-14:30:59", "midi", "12-14-16", "1".repeat(500)])
      expect(() => pageHoursFrom({ mon: t }), t).toThrow(/écrivez par exemple/);
    for (const t of ["25:00-26:00", "9h-9h", "12:75-14:00"])
      expect(() => pageHoursFrom({ mon: t }), t).toThrow(/invalide/);
    expect(() => pageHoursFrom({ mon: "8-9 10-11 12-13" })).toThrow(/Deux plages/);
  });
  it("midi, minuit, soir écrit avant le midi ; deux plages qui se chevauchent refusées (tour 149)", () => {
    const deux = { ...midi, mon_2_open: "19:00", mon_2_close: "00:00" };
    for (const t of ["midi-14h30 et 19h-minuit", "de midi à 14h30, 19h à Minuit", "19h-0h 12h-14h30"])
      expect(pageHoursFrom({ mon: t }), t).toEqual(deux);
    expect(pageHoursFrom({ mon: "11h-15h 15h-23h" })).toMatchObject({ mon_1_close: "15:00", mon_2_open: "15:00" });
    expect(pageHoursFrom({ mon: "18h-2h" })).toEqual({ mon_1_open: "18:00", mon_1_close: "02:00" });
    for (const t of ["12h-15h 14h-22h", "18h-2h 23h-1h", "11h-23h 12h-14h"])
      expect(() => pageHoursFrom({ mon: t }), t).toThrow(/chevauchent/);
  });
});
