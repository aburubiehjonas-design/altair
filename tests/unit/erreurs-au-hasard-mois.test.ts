/** Endroits non vus par le deuxième tirage du tour 166 : mois, planning proposé, brouillons, prix. Données fictives. */
import { describe, expect, it } from "vitest";
import { quotesNumber } from "@/lib/bank/names";
import { plannedFlows } from "@/lib/bank/planned";
import { Money } from "@/lib/finance";
import { DEFAULT_CORPORATE_TAX, effectiveTaxRate } from "@/lib/finance/profit";
import { versionAt } from "@/lib/finance/recipe-versions";
import { monthSummaries } from "@/lib/finance/sales-history";
import { CHECKLIST_DRAFT_MAX_AGE_MS, placesDAvant, readChecklistDraft } from "@/lib/haccp/checklist-draft";
import { messageHeures } from "@/lib/haccp/now";
import { regrouperRappels } from "@/lib/haccp/rappels-bandeau";
import { orderFamilies } from "@/lib/purchasing/family-settings";
import { newProductPrice } from "@/lib/purchasing/file-unit";
import { francoAmount, francoStatus } from "@/lib/purchasing/franco";
import { newProductFromCount } from "@/lib/purchasing/imported-stock";
import { pendingCountDraft, readCountDraft, sameEntry } from "@/lib/stock/count-draft";
import { habitsOf, productivityOf, revenueBasis, shiftCounts, weekdayOf } from "@/lib/team/auto-planning-habitudes";
import type { AutoPlanningInput } from "@/lib/team/auto-planning";
import { assignSessions, minutesApart } from "@/lib/team/emargement";
import { createGridStore } from "@/lib/team/grid-store";
import { hostWarnings, maxInterns, type OtherInternship } from "@/lib/team/internships";
import { compareWithPrevious, type VariableRow } from "@/lib/team/month-close";

describe("ventes par mois", () => {
  const ligne = (month: string, kind: string, o: object = {}) =>
    ({
      month,
      kind,
      category: "",
      label: "",
      quantity: null,
      amountHt: null,
      vat: null,
      amountTtc: null,
      tickets: null,
      covers: null,
      fileName: "a.xlsx",
      ...o,
    }) as never;
  it("ticket moyen, évolution, et mois du plus récent au plus ancien", () => {
    const s = monthSummaries([
      ligne("2025-11-01", "total", { amountHt: "1000.00", tickets: 40, covers: 80 }),
      ligne("2026-11-01", "total", { amountHt: "1200.00", tickets: 48, covers: 100 }),
      ligne("2026-11-01", "vat", { vat: "120.00" }),
      ligne("2026-11-01", "payment", { amountTtc: "1320.00" }),
    ]);
    expect(s.map((x) => x.month)).toEqual(["2026-11-01", "2025-11-01"]);
    const m = s[0]!;
    expect([m.basis, m.inProgress, m.revenue, m.revenuePrev].map((x) => (typeof x === "object" ? x.value : x))).toEqual(
      ["HT", false, "1200.00", "1000.00"],
    );
    expect(
      [m.growth, m.tickets, m.covers, m.avgTicket, m.avgCover, m.vat, m.collected].map((f) => Number(f.value)),
    ).toEqual([20, 48, 100, 25, 12, 120, 1320]);
    expect(s[1]!.growth.value).toBeNull();
  });
  it("base : la ligne de total décide ; TTC dès qu'un montant HT manque ; jamais de TTC comparé à du HT", () => {
    const [m] = monthSummaries([
      ligne("2025-11-01", "total", { amountTtc: "1100.00" }),
      ligne("2026-11-01", "total", { amountHt: "1200.00", amountTtc: "1320.00" }),
      ligne("2026-11-01", "category", { amountTtc: "50.00" }),
    ]);
    expect([m!.basis, m!.revenue.value, m!.growth.value]).toEqual(["HT", "1200.00", null]);
    expect(m!.growth.warnings.join(" ")).toContain("importé en TTC");
    const cat = monthSummaries([
      ligne("2026-11-01", "category", { category: "Plats", amountHt: "100.00", amountTtc: "110.00" }),
      ligne("2026-11-01", "category", { category: "Boissons", amountTtc: "60.00" }),
    ])[0]!;
    expect([cat.basis, cat.revenue.value]).toEqual(["TTC", "170.00"]);
  });
});

describe("fin de mois", () => {
  const p = (employeeId: string, heures: string, o: object = {}) =>
    ({ employeeId, name: employeeId, team: "salle", values: { heures, ...o } }) as unknown as VariableRow;
  const avis = (avant: VariableRow[], apres: VariableRow[], sensible = true) =>
    compareWithPrevious("e", "2026-11", "2026-10", avant, apres, sensible).map((x) => `${x.key} ${x.detail}`);
  it("heures très différentes : au moins 20 h ET au moins 40 %", () => {
    expect(avis([p("Ana", "50")], [p("Ana", "70")])).toEqual(["heures-ecart Ana (50 h → 70 h)"]);
    expect(avis([p("Ana", "50")], [p("Ana", "69,99")])).toEqual([]);
    expect(avis([p("Ana", "100")], [p("Ana", "139")])).toEqual([]);
    expect(avis([p("Ana", "0")], [p("Ana", "100")])).toEqual([]);
    expect(avis([p("Ana", "1")], [p("Ana", "101")])).toHaveLength(1);
  });
  it("variable disparue, salarié disparu, sortie connue, six lignes au plus", () => {
    expect(avis([p("Ana", "50", { transport: "90,80 €" })], [p("Ana", "50")])[0]).toMatch(/^variable-disparue Ana/);
    expect(avis([p("Ana", "50")], [])[0]).toMatch(/^salarie-disparu Ana/);
    expect(avis([p("Ana", "50", { mouvement: "Sortie le 31/10" })], [])).toEqual([]);
    const tous = Array.from({ length: 7 }, (_, i) => `P${i}`);
    const six = (n: number) =>
      avis(
        tous.slice(0, n).map((x) => p(x, "50")),
        tous.slice(0, n).map((x) => p(x, "100")),
      )[0];
    expect(six(6)).not.toContain("autre");
    expect(six(7)).toMatch(/P5 \(50 h → 100 h\) et 1 autre$/);
  });
  it("stagiaires : 3 au plus sous 20 salariés, sinon 15 % arrondis au-dessus ; délai entre deux stages", () => {
    expect([19, 20, 21, 40].map(maxInterns)).toEqual([3, 3, 4, 6]);
    const stage = (employeeId: string, startDate: string, endDate: string, tutor: string | null = null) =>
      ({ employeeId, startDate, endDate, position: "Salle", tutor, sameEstablishment: true }) as OtherInternship;
    // Stage précédent du 1er au 30 septembre : 30 jours, donc 10 jours d'attente.
    const apres = (debut: string) =>
      hostWarnings(stage("b", debut, "2026-12-31"), [stage("a", "2026-09-01", "2026-09-30")], 5);
    expect(apres("2026-10-11")).toEqual([]);
    expect(apres("2026-10-10").join()).toContain("9 jours entre les deux, il en faut au moins 10");
    expect(apres("2026-10-01").join()).toContain("aucun jour entre les deux");
    const suivis = (n: number) =>
      hostWarnings(
        stage("moi", "2026-10-01", "2026-12-31", "Léa"),
        Array.from({ length: n }, (_, i) => stage(`s${i}`, "2026-10-01", "2026-12-31", "léa ")),
        100,
      );
    expect(suivis(2)).toEqual([]);
    expect(suivis(3).join()).toContain("Léa suit 4 stagiaires");
  });
});

describe("planning proposé", () => {
  const shift = (date: string, o: object = {}) => ({
    date,
    startTime: "10:00",
    endTime: "15:00",
    breakMinutes: 0,
    team: "salle",
    tag: null,
    employeeId: "ana",
    ...o,
  });
  const entree = (o: object) =>
    ({ history: [], historyRevenueHt: null, targetProductivityHt: null, ...o }) as unknown as AutoPlanningInput;
  it("lundi vaut 0, dimanche 6", () => {
    expect(["2026-11-02", "2026-11-04", "2026-11-08"].map(weekdayOf)).toEqual([0, 2, 6]);
  });
  it("productivité : le réglage, sinon l'habitude, sinon inconnue", () => {
    const h = [shift("2026-11-02"), shift("2026-11-03")];
    expect(productivityOf(entree({ history: h, historyRevenueHt: "600", targetProductivityHt: "0.5" }))).toEqual({
      value: "0.50",
      source: "parametre",
    });
    expect(productivityOf(entree({ history: h, historyRevenueHt: "600", targetProductivityHt: "0" }))).toEqual({
      value: "60.00",
      source: "habituelle",
    });
    expect(productivityOf(entree({ history: h, historyRevenueHt: "0" })).source).toBe("inconnue");
    expect(productivityOf(entree({ historyRevenueHt: "600" })).source).toBe("inconnue");
    // Une seule minute connue suffit : 1 € en une minute font 60 € de l'heure.
    expect(productivityOf(entree({ historyRevenueHt: "1", historyRevenueMinutes: 1 })).value).toBe("60.00");
  });
  it("base de productivité : semaines vendues seulement, heures d'après la dernière vente écartées", () => {
    const ventes = new Map([
      ["2026-11-03", "100.00"],
      ["2026-11-10", "200.00"],
    ]);
    const h = [shift("2026-11-02"), shift("2026-11-10"), shift("2026-11-11"), shift("2026-10-20")];
    expect(revenueBasis(h, ventes, 2)).toEqual({ revenueHt: "300.00", minutes: 600 });
    expect(revenueBasis(h, ventes, 3)).toBeNull();
    expect(revenueBasis(h, new Map(), 0)).toBeNull();
  });
  it("habitudes : compte par jour, par forme et par personne", () => {
    const { patternsByWeekday, usualByWeekday, habit } = habitsOf(
      entree({
        history: [
          shift("2026-11-02"),
          shift("2026-11-09"),
          shift("2026-11-03"),
          shift("2026-11-16", { employeeId: null }),
        ],
      }),
    );
    const lundi = [...patternsByWeekday.get(0)!.values()][0]!;
    expect([lundi.count, lundi.employees.get("ana"), usualByWeekday.get(0), usualByWeekday.get(1)]).toEqual([
      3, 2, 900, 300,
    ]);
    expect([...habit.values()]).toEqual([3]);
  });
  it("nombre de shifts : la moyenne des semaines, moins ceux déjà posés, un au moins par équipe", () => {
    const forme = (team: string, startTime: string, count: number) => ({
      p: { team, startTime, endTime: "15:00", breakMinutes: 0, tag: null },
      count,
      employees: new Map<string, number>(),
    });
    const salle = forme("salle", "10:00", 8),
      cuisine = forme("cuisine", "10:00", 1);
    const n = (o: object, deja: unknown[] = []) => [
      ...shiftCounts([salle, cuisine], deja as never, { needed: 600, usual: 600, toAdd: 900, weeks: 4, ...o }).values(),
    ];
    // Salle : 8 en 4 semaines = 2 ; cuisine : 0,25 arrondi à 0, ramené à 1 ; 3 shifts de 5 h = 900 minutes demandées.
    expect(n({})).toEqual([2, 1]);
    expect(n({ toAdd: 600 }, [{ ...salle.p, id: "x", employeeId: null, date: "2026-11-02" }])).toEqual([1, 1]);
    // Un demi-shift d'écart au plus ; au-delà, un de plus de la forme la plus fréquente.
    expect(n({ toAdd: 1050 })).toEqual([2, 1]);
    expect(n({ toAdd: 1051 })).toEqual([3, 1]);
  });
  it("sélection dans la grille : prévenir seulement s'il y a quelque chose à quitter", () => {
    const g = createGridStore<string>((f) => f());
    let vus = 0;
    const partir = g.subscribe(() => vus++);
    g.leave();
    expect(vus).toBe(0);
    for (const part of [
      { creating: "x" },
      { bar: true },
      { selecting: true },
      { copied: "a" },
      { typing: "b" },
    ] as const) {
      g.set(part);
      const avant = vus;
      g.leave();
      expect(vus).toBe(avant + 1);
    }
    g.toggle("s1");
    expect([...g.get().selected]).toEqual(["s1"]);
    g.leave();
    expect(g.get().selected.size).toBe(0);
    g.select(true);
    expect([g.get().bar, g.get().selecting]).toEqual([true, true]);
    partir();
    const fini = vus;
    g.set({ copied: "z" });
    expect(vus).toBe(fini);
  });
  it("pointages d'une coupure : chacun son shift ; jour sans shift : à part", () => {
    const at = (h: string) => new Date(`2026-11-10T${h}:00Z`);
    const s = (id: string, startTime: string, endTime: string) =>
      ({ id, startTime, endTime, breakMinutes: 0 }) as never;
    const c = (a: string, b: string) => ({ start: at(a), end: at(b), workedMinutes: 0 }) as never;
    const r = assignSessions(
      [s("midi", "10:00", "15:00"), s("soir", "18:00", "23:00")],
      [c("09:05", "14:00"), c("16:55", "22:00")],
      at("22:30"),
    );
    expect([r.byShift.get("midi")!.length, r.byShift.get("soir")!.length, r.unassigned.length]).toEqual([1, 1, 0]);
    expect(assignSessions([], [c("09:05", "14:00")], at("22:30")).unassigned).toHaveLength(1);
  });
  it("écart entre deux heures de part et d'autre de 5 h", () => {
    expect([minutesApart("05:30", "04:55"), minutesApart("04:55", "05:30"), minutesApart("18:00", "18:10")]).toEqual([
      -35, 35, 10,
    ]);
  });
});

describe("brouillons et rappels", () => {
  const items = ["Frigos", "Sols"];
  const brouillon = (o: object = {}) =>
    JSON.stringify({
      v: 1,
      at: 1_000_000_000,
      ref: "r",
      items,
      answers: ["oui", ""],
      notes: ["", ""],
      comment: "",
      ...o,
    });
  it("liste de contrôle : trois heures, une minute d'avance d'horloge, et rien d'abîmé", () => {
    const lu = (ms: number, o: object = {}) => readChecklistDraft(brouillon(o), 1_000_000_000 + ms, items) !== null;
    expect([lu(0), lu(CHECKLIST_DRAFT_MAX_AGE_MS), lu(CHECKLIST_DRAFT_MAX_AGE_MS + 1)]).toEqual([true, true, false]);
    expect([lu(-60_000), lu(-60_001)]).toEqual([true, false]);
    for (const abime of [
      { v: 2 },
      { at: "1" },
      { ref: "" },
      { items: "x" },
      { comment: 1 },
      { answers: ["oui"] },
      { notes: ["", 1] },
      { answers: ["peut-être", ""] },
    ])
      expect(lu(0, abime)).toBe(false);
  });
  it("liste modifiée : une réponse suit son texte, un texte en double seulement s'il l'est autant", () => {
    expect(placesDAvant(["A", "B", "B"], ["B", "A", "B", "C"])).toEqual([1, 0, 2, -1]);
    expect(placesDAvant(["A", "B", "B"], ["B", "A"])).toEqual([-1, 0]);
    expect(readChecklistDraft(brouillon({ comment: "vu" }), 1_000_000_000, ["Neuf"])).toMatchObject({
      answers: [""],
      modifiee: true,
    });
    expect(readChecklistDraft(brouillon(), 1_000_000_000, ["Neuf"])).toBeNull();
  });
  it("comptage gardé : même saisie, champs vides, produits déjà touchés", () => {
    const e = (packs: string, units: string) => ({ packs, units });
    expect([
      sameEntry(e("1", ""), e("1", "")),
      sameEntry(e("1", ""), e("1", "2")),
      sameEntry(undefined, e("", "")),
    ]).toEqual([true, false, true]);
    expect(readCountDraft(JSON.stringify({ a: e("1", ""), b: e("", "2"), c: e("", " "), d: { packs: 1 } }))).toEqual({
      a: e("1", ""),
      b: e("", "2"),
    });
    const garde = { a: e("1", ""), b: e("2", ""), c: e("3", "") };
    expect(pendingCountDraft(garde, { a: e("", ""), b: e("2", ""), c: e("", "") }, new Set(["c"]))).toEqual({
      a: e("1", ""),
    });
  });
  it("rappels d'un même produit : une ligne, le plus grave, la date la plus récente", () => {
    const r = (label: string, strength: string, jour: string) => ({
      label,
      brand: "M",
      strength,
      publishedAt: new Date(`${jour}T00:00:00Z`),
    });
    const vus = regrouperRappels([
      r("Brie", "a_verifier", "2026-11-09"),
      r("Brie", "certain", "2026-11-01"),
      r("Thon", "probable", "2026-11-10"),
      r("Lait", "certain", "2026-11-05"),
    ]);
    expect(vus.map((x) => [x.label, x.strength, x.rappels, x.publishedAt.toISOString().slice(0, 10)])).toEqual([
      ["Brie", "certain", 2, "2026-11-09"],
      ["Lait", "certain", 1, "2026-11-05"],
      ["Thon", "probable", 1, "2026-11-10"],
    ]);
  });
  it("heures de relevé : le message dit si l'heure choisie suffit", () => {
    expect(messageHeures(["08:00"], [1])).toBe("Enregistré.");
    expect(messageHeures(["08:00"], [1, 2])).toContain("demande 2 relevés par jour");
    expect(messageHeures(["08:00", "18:00"], [])).toBe("Enregistré.");
    expect(messageHeures([], [1])).toMatch(/^Enregistré\. Sans heure choisie/);
  });
});

describe("prix, produits, banque", () => {
  it("impôt : bénéfice ramené à une année, taux nul sans bénéfice, période vide refusée", () => {
    const t = (montant: string, jours: number) =>
      Number(effectiveTaxRate(Money.of(montant), jours, DEFAULT_CORPORATE_TAX).ratePct);
    expect([t("10000", 365), t("0", 365), t("-5", 365)]).toEqual([15, 0, 0]);
    // 1 000 € en un jour = 365 000 € l'an : (42 500 × 15 % + 322 500 × 25 %) ÷ 365 000 = 23,84 %.
    expect(t("1000", 1)).toBeCloseTo(23.8356, 3);
    expect(() => t("10", 0)).toThrow("Période vide");
  });
  it("version d'une recette : la plus récente déjà en vigueur, le numéro le plus haut à date égale", () => {
    const v = (version: number, effectiveFrom: string | null) => ({ version, effectiveFrom });
    const l = [v(3, "2026-11-10"), v(2, "2026-11-10"), v(1, null), v(4, "2026-12-01")];
    expect(["2026-11-09", "2026-11-10", "2026-12-01"].map((d) => versionAt(l, d)?.version)).toEqual([1, 3, 4]);
    expect(versionAt([...l].reverse(), "2026-11-10")?.version).toBe(3);
    expect(versionAt([v(1, "2026-11-10")], "2026-11-09")).toBeNull();
  });
  it("catégories : les rangées d'abord, « Autres » toujours à la fin", () => {
    const r = { viandes: { position: 1 }, epicerie: { position: 0 } } as never;
    const tri = (l: string[]) => orderFamilies(l, r);
    expect(orderFamilies(["Autres", "Vins", "Eaux"], null)).toEqual(["Eaux", "Vins", "Autres"]);
    const vus = tri(["Autres", "Vins", "Eaux"]);
    expect(vus.at(-1)).toBe("Autres");
    expect(tri(["Vins", "Autres", "Eaux"])).toEqual(vus);
  });
  it("franco : pourcentage atteint, couleur à partir de la moitié, singulier et pluriel", () => {
    const etat = (ht: string) =>
      francoStatus({ unit: "eur", min: "200" } as never, [{ item: {} as never, stockQty: "1", ht }]).progress;
    expect(etat("99.99")).toMatchObject({ pct: 49, tone: "danger", missing: "100.01" });
    expect(etat("100")).toMatchObject({ pct: 50, tone: "warning" });
    expect(etat("200")).toMatchObject({ pct: 100, tone: "success", missing: "0" });
    expect([
      francoAmount("bouteilles" as never, "1"),
      francoAmount("bouteilles" as never, "2"),
      francoAmount("L", "50.5"),
    ]).toEqual(["1 bouteille", "2 bouteilles", "50,5 L"]);
  });
  it("prix écrit pour 100 g, inventaire en grammes", () => {
    expect(newProductPrice("12", "100 g", "kg")).toEqual({ unit: "kg", price: "120" });
    expect(newProductPrice("12", "", "pièce")).toEqual({ unit: "pièce", price: "12" });
    expect(newProductFromCount("500", "g", "1")).toMatchObject({ quantity: "0.5", unit: "kg", price: "1" });
    expect(newProductFromCount("500", "g", "8.50")).toMatchObject({ quantity: "0.5", unit: "kg", price: "8.5" });
    expect(newProductFromCount("500", "g", null)).toMatchObject({ quantity: "0.5", unit: "kg", price: null });
    expect(newProductFromCount("3", "pièce", "2")).toEqual({ quantity: "3", unit: "pièce", price: "2", note: null });
  });
  it("numéro de facture dans un libellé : entier, annoncé s'il est court, avec ou sans tirets", () => {
    const q = (l: string, n: string) => quotesNumber(l, n);
    expect([q("VIR 1234", "1234"), q("CB 12345", "1234"), q("VIR 91234", "1234")]).toEqual([true, false, false]);
    expect([q("FACT 12", "12"), q("PRLV 12", "12")]).toEqual([true, false]);
    expect([q("VIR 2026-12-15", "2026-12"), q("VIR 01-2026", "2026")]).toEqual([false, false]);
    expect([q("VIR FA 2026 0012", "FA-2026-0012"), q("VIR F A 1 2", "FA12")]).toEqual([true, false]);
    expect([q("VIR FA 123", "FA-123"), q("VIR FA 1234", "FA-123")]).toEqual([true, false]);
  });
  it("flux prévus : payé jusqu'à trois jours avant sa date, compté sinon", () => {
    const loyer = {
      label: "Loyer",
      category: "loyer",
      amount: "-1000.00",
      startDate: "2026-11-13",
      recurrence: "once",
      endDate: null,
    };
    const flux = (date: string, today = "2026-11-10") =>
      plannedFlows(
        [loyer] as never,
        [{ date, amount: "-1000.00", category: "loyer", label: "VIR" }] as never,
        today,
        "2026-11-30",
      );
    expect([flux("2026-11-10").flows.length, flux("2026-11-10").notes.length]).toEqual([0, 1]);
    expect(flux("2026-11-09").flows.map((f) => f.date)).toEqual(["2026-11-13"]);
    expect(flux("2026-11-09").unreadFrom).toBe("2026-11-10");
    expect(flux("2026-11-08").unreadFrom).toBe("2026-11-09");
  });
});
