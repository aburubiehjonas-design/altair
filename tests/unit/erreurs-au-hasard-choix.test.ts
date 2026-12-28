/** Répartition des ventes et planning proposé, vérifiés endroit par endroit. Données fictives, attendus à la main. */
import { describe, expect, it } from "vitest";
import { computeSalesMetrics, type SaleLineInput } from "@/lib/finance";
import { SALES_UNAVAILABLE } from "@/lib/finance/sales-metrics-commun";
import {
  proposePlanning,
  type AutoEmployee,
  type AutoPlanningInput,
  type HistoryShift,
} from "@/lib/team/auto-planning";
import { shiftCounts } from "@/lib/team/auto-planning-habitudes";
import { staffPlan } from "@/lib/team/auto-planning-personnes";
import { weekDates } from "@/lib/team/planning";

describe("répartition des ventes", () => {
  let n = 0;
  const ligne = (amountHt: string, o: Partial<SaleLineInput> = {}): SaleLineInput => ({
    id: `r${++n}`,
    establishmentId: "E1",
    businessDate: "2026-11-02",
    ticketRef: "T1",
    amountHt,
    vatRate: "0.0000",
    vatAmount: "0.00",
    amountTtc: amountHt,
    covers: null,
    paymentMethod: "CB",
    status: "real_unvalidated",
    batchId: "b1",
    formatVersion: 2,
    ...o,
  });
  const calc = (sales: SaleLineInput[], o: object = {}) =>
    computeSalesMetrics({
      period: { from: "2026-11-01", to: "2026-11-30" },
      sales,
      lastSyncAt: null,
      isDemo: false,
      withServerDetail: true,
      ...o,
    });
  it("les plus gros montants d'abord, ce qui n'a pas de catégorie toujours à la fin", () => {
    const l = [ligne("100.00"), ligne("10.00", { category: "Plats" }), ligne("20.00", { category: "Boissons" })];
    for (const ordre of [l, [...l].reverse()]) {
      const c = calc(ordre).byCategory;
      expect(c.rows.map((r) => [r.key, r.ht.value, r.ht.key])).toEqual([
        ["boissons", "20.00", "category_ht_boissons"],
        ["plats", "10.00", "category_ht_plats"],
        ["", "100.00", "category_ht_none"],
      ]);
      // 30 € connus sur 130 € : 76,92 % sans catégorie.
      expect(c.coverage.warnings[0]).toMatch(/^76,92 % du CA HT sans cette information/);
    }
    const complet = calc([ligne("10.00", { category: "Plats" })]).byCategory;
    expect([complet.coverage.value, complet.coverage.warnings, complet.rows[0]!.sharePct.warnings]).toEqual([
      "100.00",
      [],
      [],
    ]);
  });
  it("part d'un produit : calculée sur le total, impossible pour un remboursement", () => {
    const parts = (...x: [string, string][]) =>
      calc(x.map(([product, ht]) => ligne(ht, { product, quantity: "1" }))).topProducts.rows.map((r) => [
        r.label,
        r.sharePct.value,
        r.sharePct.warnings.length,
      ]);
    expect(parts(["Tarte", "30.00"], ["Flan", "10.00"])).toEqual([
      ["Tarte", "75.00", 0],
      ["Flan", "25.00", 0],
    ]);
    expect(parts(["Tarte", "30.00"], ["Flan", "-10.00"])).toEqual([
      ["Tarte", "150.00", 0],
      ["Flan", null, 1],
    ]);
    expect(parts(["Tarte", "10.00"], ["Flan", "-10.00"]).map((r) => r[1])).toEqual([null, null]);
    expect(parts(["Tarte", "0.00"])).toEqual([["Tarte", null, 1]]);
  });
  it("heures : la journée commence à 5 h et finit à 4 h", () => {
    const h = calc(["04:10", "23:00", "05:00", "00:30", "12:15"].map((soldTime) => ligne("1.00", { soldTime }))).byHour;
    expect(h.rows.map((r) => r.key)).toEqual(["05", "12", "23", "00", "04"]);
  });
  it("chaque information absente dit laquelle", () => {
    const r = calc([ligne("10.00")]);
    const motif = (k: string) => [SALES_UNAVAILABLE.find((u) => u.key === k)!.reason];
    expect(
      [r.byHour, r.byService, r.byChannel, r.byServer].map((b) => [
        b.rows.length,
        b.coverage.value,
        b.coverage.warnings,
      ]),
    ).toEqual(["hour", "service", "channel", "server"].map((k) => [0, null, motif(k)]));
  });
  it("service écrit dans le fichier ou déduit de l'heure ; famille sans règle", () => {
    const periodes = new Map([["E1", [{ name: "Midi", startTime: "11:00", endTime: "15:00" }] as never]]);
    const ecrit = calc([ligne("1.00", { service: "Midi" })], { servicePeriods: periodes }).byService;
    expect(ecrit.coverage.warnings).toEqual([]);
    const f = (rules: unknown[]) =>
      calc([ligne("1.00", { category: "Vins" })], { families: { configured: true, rules } });
    expect(f([]).byFamily.rows).toEqual([]);
    expect(f([]).unavailable.map((u) => u.key)).toContain("family");
    const une = f([{ kind: "category", key: "vins", familyName: "Boissons" }]);
    expect(une.byFamily.rows.map((r) => r.label)).toEqual(["Boissons"]);
    expect(une.unavailable.map((u) => u.key)).not.toContain("family");
  });
});

describe("planning proposé", () => {
  const LUNDI = "2026-11-02";
  const days = weekDates(LUNDI);
  const midi = { team: "Salle", startTime: "10:00", endTime: "15:00", breakMinutes: 0, tag: null };
  const histoire = (employeeId: string | null, jour = 0, o: object = {}): HistoryShift[] =>
    [26, 19, 12, "05"].map((d) => ({
      ...midi,
      employeeId,
      date: new Date(Date.parse(`2026-10-${d}T00:00:00Z`) + jour * 86_400_000).toISOString().slice(0, 10),
      ...o,
    }));
  const personne = (
    id: string,
    contractMinutes: number | null = 2100,
    o: Partial<AutoEmployee> = {},
  ): AutoEmployee => ({
    id,
    name: id,
    team: "Salle",
    contractMinutes,
    activeDays: days,
    ...o,
  });
  const entree = (o: Partial<AutoPlanningInput>): AutoPlanningInput => ({
    monday: LUNDI,
    days: [{ date: LUNDI, forecastHt: "500", closed: false, labels: [] }],
    targetProductivityHt: "100",
    historyRevenueHt: null,
    history: histoire(null),
    historyWeeks: 4,
    employees: [],
    existing: [],
    previousDay: [],
    absences: [],
    ...o,
  });
  const choisi = async (o: Partial<AutoPlanningInput>) => {
    const s = (await proposePlanning(entree(o))).shifts;
    return s.map((x) => [x.employeeId, x.reason]);
  };
  it("qui : celui dont le contrat le permet, puis l'habitude du jour, puis l'habitude tout court", async () => {
    const habitude = "fait d'habitude ce shift ce jour-là",
      heures = "heures de contrat disponibles";
    const h = histoire("zoe");
    expect(await choisi({ history: h, employees: [personne("ana"), personne("zoe")] })).toEqual([["zoe", habitude]]);
    expect(await choisi({ history: h, employees: [personne("zoe", 299), personne("ana", 300)] })).toEqual([
      ["ana", heures],
    ]);
    expect(await choisi({ history: h, employees: [personne("ana", 299), personne("zoe", 300)] })).toEqual([
      ["zoe", habitude],
    ]);
    const mardi = [...histoire(null), ...histoire("zoe", 1)];
    expect(await choisi({ history: mardi, employees: [personne("ana"), personne("zoe")] })).toEqual([["zoe", heures]]);
    expect(await choisi({ employees: [personne("ana", 2100), personne("zoe", 2340)] })).toEqual([["zoe", heures]]);
    expect(await choisi({ employees: [personne("zoe"), personne("ana")] })).toEqual([["ana", heures]]);
  });
  it("qui : contrat inconnu ou trop court, dit tel quel", async () => {
    expect(await choisi({ employees: [personne("ana", null), personne("zoe", 60)] })).toEqual([
      ["zoe", "au-delà de son contrat : personne n'a assez d'heures disponibles"],
    ]);
    expect(await choisi({ employees: [personne("ana", null)] })).toEqual([
      ["ana", "disponible, mais sans heures de contrat connues"],
    ]);
    expect(await choisi({ employees: [] })).toEqual([
      [null, "personne de l'équipe n'est disponible dans les limites légales"],
    ]);
    const r = await proposePlanning(entree({ employees: [personne("zoe", 60)] }));
    expect(r.warnings).toEqual(["zoe : 4h au-delà du contrat (heures supplémentaires à valider)."]);
  });
  it("coupure : la personne déjà là le midi garde le soir", async () => {
    const soir = { startTime: "18:00", endTime: "22:00" };
    const pose = [{ ...midi, id: "x", employeeId: "zoe", date: LUNDI }];
    // 9 h nécessaires, 5 h posées : il reste le soir.
    const o = {
      days: [{ date: LUNDI, forecastHt: "900", closed: false, labels: [] }],
      history: [...histoire(null), ...histoire(null, 0, soir)],
      existing: pose,
      employees: [personne("ana"), personne("zoe")],
    };
    const s = (await proposePlanning(entree(o))).shifts;
    expect(s.map((x) => [x.employeeId, x.startTime])).toEqual([["zoe", "18:00"]]);
  });
  it("jours : hier rien, aujourd'hui oui ; dans l'ordre de la semaine ; note quand rien n'est proposé", async () => {
    const jour = (i: number, forecastHt: string | null = "500", closed = false) => ({
      date: days[i]!,
      forecastHt,
      closed,
      labels: [],
    });
    const history = [...histoire(null), ...histoire(null, 1)];
    const lire = async (o: Partial<AutoPlanningInput>) => {
      const r = await proposePlanning(entree({ history, ...o }));
      return [r.shifts.map((s) => s.date), r.days.map((d) => [d.neededMinutes, d.proposedMinutes, d.note])];
    };
    expect(await lire({ days: [jour(1), jour(0)], today: days[1] })).toEqual([
      [days[1]],
      [
        [300, 300, null],
        [300, 0, "Jour déjà passé : rien n'est proposé."],
      ],
    ]);
    expect((await lire({ days: [jour(1), jour(0)] }))[0]).toEqual([days[0], days[1]]);
    expect((await lire({ days: [jour(0, null), jour(1, "0"), jour(2), jour(0, "500", true)] }))[1]).toEqual([
      [300, 300, "Pas de prévision de CA : heures habituelles de ce jour."],
      [0, 0, "Aucune vente prévue ce jour-là : rien n'est proposé."],
      [null, 0, "Aucun shift habituel ce jour de semaine : rien n'est proposé."],
      [0, 0, "Établissement fermé ce jour-là : aucun shift proposé."],
    ]);
    // 512 € à 100 € de l'heure : 307 minutes, arrondies au quart d'heure.
    expect((await lire({ days: [jour(0, "512")] }))[1]).toEqual([[300, 300, null]]);
    expect((await lire({ days: [jour(0, null)], targetProductivityHt: null }))[1]).toEqual([
      [300, 300, "Pas de prévision de CA : heures habituelles de ce jour."],
    ]);
    expect((await lire({ days: [jour(0)], targetProductivityHt: null }))[1]).toEqual([
      [300, 300, "Productivité inconnue : heures habituelles de ce jour."],
    ]);
  });
  it("peut prendre le shift : absence, chevauchement, amplitude de 13 h, 11 h de repos, 5 jours, 48 h", () => {
    const pose = (date: string, startTime: string, endTime: string) => ({
      ...midi,
      id: `${date}${startTime}`,
      employeeId: "ana",
      date,
      startTime,
      endTime,
    });
    const peut = (startTime: string, endTime: string, o: Partial<AutoPlanningInput> = {}, date = days[1]!) =>
      staffPlan(entree(o)).canTake(personne("ana"), date, { ...midi, startTime, endTime });
    const avec = (...l: ReturnType<typeof pose>[]) => ({ existing: l });
    const mardi = days[1]!,
      mercredi = days[2]!;
    expect(peut("10:00", "15:00")).toBe(true);
    expect(peut("10:00", "15:00", {}, "2026-11-09")).toBe(false);
    expect(peut("10:00", "15:00", { absences: [{ employeeId: "ana", date: mardi } as never] })).toBe(false);
    expect(peut("10:00", "15:00", { absences: [{ employeeId: "bob", date: mardi } as never] })).toBe(true);
    // Le service suivant peut commencer à la minute où le premier finit.
    expect([
      peut("15:00", "17:00", avec(pose(mardi, "10:00", "15:00"))),
      peut("14:59", "17:00", avec(pose(mardi, "10:00", "15:00"))),
    ]).toEqual([true, false]);
    expect([
      peut("20:00", "23:00", avec(pose(mardi, "10:00", "12:00"))),
      peut("20:00", "23:01", avec(pose(mardi, "10:00", "12:00"))),
    ]).toEqual([true, false]);
    expect([
      peut("10:00", "15:00", avec(pose(LUNDI, "18:00", "23:00"))),
      peut("09:59", "15:00", avec(pose(LUNDI, "18:00", "23:00"))),
    ]).toEqual([true, false]);
    expect([
      peut("18:00", "23:00", avec(pose(mercredi, "10:00", "15:00"))),
      peut("18:00", "23:01", avec(pose(mercredi, "10:00", "15:00"))),
    ]).toEqual([true, false]);
    const cinq = [0, 2, 3, 4, 5].map((i) => pose(days[i]!, "10:00", "12:00"));
    expect([peut("10:00", "12:00", avec(...cinq.slice(1))), peut("10:00", "12:00", avec(...cinq))]).toEqual([
      true,
      false,
    ]);
    expect(peut("14:00", "16:00", avec(...cinq), LUNDI)).toBe(true);
  });
  it("nombre de shifts : la forme la plus fréquente s'ajoute, la plus rare s'enlève", () => {
    const forme = (team: string, startTime: string, count: number) => ({
      p: { ...midi, team, startTime },
      count,
      employees: new Map<string, number>(),
    });
    const rare = { ...forme("Salle", "10:00", 4) },
      courante = forme("Salle", "10:00", 8);
    courante.p = { ...courante.p, breakMinutes: 0, startTime: "09:00", endTime: "14:00" };
    const n = (l: ReturnType<typeof forme>[], toAdd: number) => [
      ...shiftCounts(l, [], { needed: 900, usual: 900, toAdd, weeks: 4 }).values(),
    ];
    for (const [l, i] of [
      [[rare, courante], 1],
      [[courante, rare], 0],
    ] as const) {
      const ordre = (r: number, c: number) => (i ? [r, c] : [c, r]);
      expect(n([...l], 900)).toEqual(ordre(1, 2));
      expect(n([...l], 1200)).toEqual(ordre(1, 3));
      expect(n([...l], 600)).toEqual(ordre(0, 2));
      expect(n([...l], 0)).toEqual(ordre(0, 1));
    }
    // Une équipe sans forme retenue : la plus fréquente des siennes.
    const plonge = [forme("Plonge", "10:00", 1), { ...forme("Plonge", "09:00", 1), count: 2 }];
    plonge[1]!.p = { ...plonge[1]!.p, endTime: "14:00" };
    expect([...shiftCounts(plonge, [], { needed: 300, usual: 300, toAdd: 300, weeks: 8 }).values()]).toEqual([0, 1]);
  });
});
