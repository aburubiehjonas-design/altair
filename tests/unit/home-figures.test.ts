import { describe, expect, it } from "vitest";
import type { DailyActual, Figure } from "@/lib/finance";
import { computeRevenueForecast } from "@/lib/finance";
import {
  closedWeekdays,
  comparedDays,
  dayFigure,
  dayOccasion,
  goalShare,
  homeBrief,
  lastSalesDay,
  lateSales,
  unlikeDays,
  monthLanding,
  tileChange,
  tileValue,
  TILE_MEANING,
  wholeEuros,
  type HomeTile,
} from "@/lib/home/figures";
import { HOME_ITEMS, HOME_TILES, hiddenItems, mergeHomeItems } from "@/lib/home/prefs";
import { emptyTodoMessage, fromDueDocuments, type DueDocument } from "@/lib/home/todo";
import { deMois, frDate, pastDay } from "@/lib/home/dates";
import { addDaysIso } from "@/lib/reports/period";

// Audit 360° du 23/12/2026, chantier 08 (Accueil) : calculs vérifiés à la main, données fictives.
/** Espaces insécables des montants ramenées à des espaces simples, pour des attentes lisibles. */
const plain = (v: unknown) => JSON.parse(JSON.stringify(v).replace(/[\u00a0\u202f]/g, " "));
const META = { computedAt: "2026-12-23T10:00:00Z", lastSyncAt: null, isDemo: true };
const fig = (value: string | null, unit: Figure["unit"] = "EUR"): Figure => ({
  ...dayFigure([], "2026-12-22", META),
  value,
  unit,
});
const sale = (establishmentId: string, date: string, amountHt: string): DailyActual => ({
  establishmentId,
  date,
  amountHt,
  covers: null,
  status: "real_unvalidated",
});

describe("Accueil › affichage des chiffres", () => {
  it("arrondit à l'euro sans perdre le signe, et n'affiche jamais 0 à la place d'une donnée absente", () => {
    expect(plain(wholeEuros("48230.50"))).toBe("48 231 €");
    expect(plain(wholeEuros("-1234567.49"))).toBe("−1 234 567 €");
    expect(plain(wholeEuros("-0.20"))).toBe("0 €");
    expect(tileValue(fig(null))).toBe("Donnée manquante");
    expect(tileValue(fig("44.87", "percent"))).toBe("44,9 %");
    expect(tileValue(fig("-3.2", "percent"))).toBe("−3,2 %");
    expect(tileValue(fig("-1028.5", "percent"))).toBe("−1 028,5 %");
  });

  it("une hausse de coût est une mauvaise nouvelle, une hausse de ventes une bonne", () => {
    expect(tileChange(fig("110"), fig("100"))).toEqual({ text: "+10,0 %", tone: "good", direction: "up" });
    expect(tileChange(fig("36", "percent"), fig("34", "percent"), true)).toEqual({
      text: "+2,0 pt",
      tone: "bad",
      direction: "up",
    });
    expect(tileChange(fig("90"), fig("100"))?.text).toBe("−10,0 %");
    expect(tileChange(fig("100"), fig(null))).toBeNull();
    expect(tileChange(fig("100"), null)).toBeNull();
  });

  it("après une perte l'an dernier, l'évolution est en euros", () => {
    expect(plain(tileChange(fig("500"), fig("-1000")))).toEqual({ text: "+1 500 €", tone: "good", direction: "up" });
  });
});

describe("Accueil › jours comparés à l'an dernier (contre-audit CA08-01)", () => {
  it.each([
    ["2026-12-01", "2025-12-02", "comparé aux mêmes jours de la semaine l'an dernier"],
    ["2026-11-01", "2025-11-01", "comparé aux mêmes dates l'an dernier"],
  ])("du %s face au %s", (now, before, text) =>
    expect(comparedDays({ period: { from: now }, previous: { from: before } })).toBe(text),
  );
});

describe("Accueil › dernier jour reçu", () => {
  it("prend le dernier jour terminé, jamais la journée en cours, et retient les restaurants concernés", () => {
    const rows = [
      sale("a", "2026-12-21", "100.10"),
      sale("b", "2026-12-21", "50.20"),
      sale("a", "2026-12-22", "80"),
      sale("a", "2026-12-23", "5"),
    ];
    const last = lastSalesDay(rows, "2026-12-23", META)!;
    expect(last).toMatchObject({ date: "2026-12-22", establishmentIds: ["a"] });
    expect(last.figure.value).toBe("80.00");
    expect(dayFigure(rows, "2026-12-21", META).value).toBe("150.30");
    expect(lastSalesDay([sale("a", "2026-12-23", "5")], "2026-12-23", META)).toBeNull();
    expect(dayFigure([], "2026-12-21", META)).toMatchObject({ value: null, status: "missing", reliability: "none" });
  });
});

describe("Accueil › ventes en retard", () => {
  const period = { from: "2026-12-01", to: "2026-12-22" }; // le 22 est un mardi
  it("un jour habituel de fermeture n'est pas un retard, un jour ouvert manquant en est un", () => {
    const rows = [sale("a", "2026-12-20", "1"), sale("b", "2026-12-22", "1"), sale("b", "2026-12-23", "1")];
    const closed = (days: number[]) => new Map([["a", new Set(days)]]);
    expect(lateSales(rows, ["a", "b", "vide"], period, closed([1, 2]))).toEqual([]);
    expect(lateSales(rows, ["a", "b", "vide"], period, closed([1]))).toEqual([{ id: "a", until: "2026-12-20" }]);
  });
});

describe("Accueil › jours fériés et fermetures notées", () => {
  const upTo = (day: string) => [sale("a", day, "1")];
  const none = new Map<string, Set<number>>();
  it("fermé à Noël : pas de « ventes en retard » le lendemain, mais le 26 manquant en est un", () => {
    expect(lateSales(upTo("2026-12-24"), ["a"], { from: "2026-12-01", to: "2026-12-25" }, none)).toEqual([]);
    expect(lateSales(upTo("2026-12-24"), ["a"], { from: "2026-12-01", to: "2026-12-26" }, none)).toEqual([
      { id: "a", until: "2026-12-24" },
    ]);
  });
  it("une fermeture notée ne vaut que pour son restaurant", () => {
    const noted = [21, 22].map((d) => ({ establishmentId: "a", date: `2026-12-${d}` }));
    const rows = [...upTo("2026-12-20"), sale("b", "2026-12-20", "1")];
    const period = { from: "2026-12-01", to: "2026-12-22" };
    expect(lateSales(rows, ["a", "b"], period, none, noted)).toEqual([{ id: "b", until: "2026-12-20" }]);
  });
  it("un réveillon ne se compare pas à un jour ordinaire, ni l'inverse", () => {
    expect(unlikeDays("2026-12-24", "2025-12-25")).toBe("Réveillon de Noël, sans comparaison");
    expect(unlikeDays("2026-12-23", "2025-12-24")).toBe("Réveillon de Noël l'an dernier");
    expect(unlikeDays("2026-12-22", "2025-12-23")).toBeNull();
    // Lundi de Pâques face au lundi de Pâques : même fête, la comparaison garde son sens.
    expect(unlikeDays("2027-03-29", "2026-04-06")).toBeNull();
  });
});

describe("Accueil › fin de mois prévue", () => {
  const today = "2026-12-23";
  /** Ventes de 100 € par jour, sauf le dimanche, sur les 7 semaines avant aujourd'hui et autour de l'an dernier. */
  const open = (id: string, from: string, days: number, skipSunday: boolean) =>
    Array.from({ length: days }, (_, i) => addDaysIso(from, i))
      .filter((d) => !skipSunday || new Date(`${d}T00:00:00Z`).getUTCDay() !== 0)
      .map((d) => sale(id, d, "100"));
  const recent = open("a", addDaysIso(today, -49), 49, true);
  const forecast = (history: DailyActual[]) =>
    computeRevenueForecast({
      period: { from: "2026-12-01", to: "2026-12-31" },
      establishmentIds: ["a"],
      history,
      reservations: [],
      closures: [],
      lastSyncAt: null,
      isDemo: true,
    });
  const lastYear = open("a", "2025-11-01", 100, true);
  const input = {
    month: { from: "2026-12-01", to: "2026-12-31" },
    from: new Map([["a", today]]),
    actuals: recent,
  };

  it("reconnaît le jour de fermeture habituel, pas un restaurant qui vient d'ouvrir", () => {
    expect([...closedWeekdays(recent, "a", today)]).toEqual([0]);
    // Un dimanche ouvert avant Noël reste une exception ; deux dimanches, un nouveau jour d'ouverture (C19-152).
    const sunday = (date: string) => ({ ...recent[0]!, establishmentId: "a", date });
    expect([...closedWeekdays([...recent, sunday("2026-12-20")], "a", today)]).toEqual([0]);
    expect(closedWeekdays([...recent, sunday("2026-12-13"), sunday("2026-12-20")], "a", today).size).toBe(0);
    expect(closedWeekdays(recent.slice(-5), "a", today).size).toBe(0);
    expect(closedWeekdays(recent, "inconnu", today).size).toBe(0);
  });

  it("ventes reçues + prévision, le dimanche fermé compte zéro", () => {
    // 1er au 22 décembre 2026 : 22 jours dont 3 dimanches (6, 13, 20) = 19 × 100. Du 23 au 31 : 9 jours dont 1 dimanche = 8 × 100.
    const f = monthLanding({ ...input, forecast: forecast(lastYear), closed: new Map([["a", new Set([0])]]) });
    expect(f).toMatchObject({ value: "2700.00", status: "forecast" });
    expect(f.warnings.join(" ")).toContain("fermeture habituelle");
  });

  it("sans ventes de l'an dernier, le total est manquant et dit pourquoi", () => {
    const f = monthLanding({ ...input, forecast: forecast([]), closed: new Map([["a", new Set([0])]]) });
    expect(f).toMatchObject({ value: null, status: "missing", reliability: "none" });
    expect(f.warnings[0]).toContain("sans prévision possible");
  });

  it("part de l'objectif : jamais de division par zéro", () => {
    expect(goalShare("95000", "100000")).toBe("95");
    expect(goalShare("95000", "0")).toBeNull();
    expect(goalShare("-2002", "192000")).toBe("0");
    expect(goalShare(null, "100000")).toBeNull();
    expect(goalShare("1", null)).toBeNull();
  });
});

describe("Accueil › En bref", () => {
  const tile = (key: HomeTile["key"], over: Partial<HomeTile>): HomeTile => ({
    key,
    label: key,
    figure: fig("100"),
    second: null,
    change: null,
    note: null,
    alert: false,
    href: `/x/${key}`,
    ...over,
  });
  const calm = { urgent: { count: 0, first: null }, openShifts: 0, away: 0, lateDeliveries: 0, monthName: "décembre" };

  it("trois lignes au plus, la plus grave d'abord", () => {
    const lines = homeBrief({
      ...calm,
      urgent: { count: 2, first: "Relevé en retard" },
      openShifts: 1,
      away: 0,
      lateDeliveries: 3,
      tiles: [
        tile("resultat", { figure: fig("-1500.40"), alert: true }),
        tile("salaires", { alert: true, figure: fig("41.2", "percent") }),
      ],
    });
    expect(lines.map((l) => l.key)).toEqual(["urgent", "perte", "salaires"]);
    expect(lines[0]!.text).toBe("2 tâches urgentes, d'abord « Relevé en retard ».");
    expect(plain(lines[1]!.text)).toBe("Perte estimée de 1 500 € en décembre.");
    expect(lines[2]!.text).toContain("41,2 %");
  });

  it("un matin sans urgence dit ce qui s'arrête ce soir (C08-267)", () => {
    const text = (count: number, urgent = 0) =>
      homeBrief({
        ...calm,
        urgent: { count: urgent, first: "Relevé en retard" },
        tonight: { count, first: "2 relevés de température", hour: "11:00" },
        tiles: [],
      }).map((l) => l.text);
    expect(text(3)).toEqual(["3 tâches à finir avant ce soir, d'abord « 2 relevés de température », avant 11:00."]);
    expect(text(1)).toEqual(["Une tâche à finir avant ce soir : « 2 relevés de température », avant 11:00."]);
    expect(text(3, 1)).toEqual(["Une tâche urgente : « Relevé en retard »."]);
  });

  it("ne se félicite pas d'un résultat incomplet, et ne dit rien quand il n'y a rien à dire", () => {
    expect(homeBrief({ ...calm, tiles: [tile("resultat", { note: "sans les salaires" })] })).toEqual([]);
    expect(
      homeBrief({ ...calm, tiles: [tile("achats", { alert: true, note: "nourriture 35,0 %, objectif 28,0 %" })] })[0]!
        .text,
    ).toBe("Achats au-dessus de votre objectif : nourriture 35,0 %, objectif 28,0 %.");
    expect(homeBrief({ ...calm, tiles: [tile("resultat", {})] }).map((l) => l.key)).toEqual(["resultat"]);
    expect(homeBrief({ ...calm, tiles: [] })).toEqual([]);
  });

  it("caisse en retard : le mois incomplet est annoncé, jamais une fausse perte", () => {
    const lines = homeBrief({
      ...calm,
      tiles: [
        tile("ca-mois", { note: "ventes reçues jusqu'au 10 déc.", alert: true }),
        tile("resultat", { figure: fig("-9000"), note: "ventes incomplètes" }),
      ],
    });
    expect(lines.map((l) => l.text)).toEqual(["Chiffres du mois incomplets : ventes reçues jusqu'au 10 déc."]);
  });

  it("équipe, livraisons et ventes", () => {
    const change = (tone: "good" | "bad" | "neutral", direction: "up" | "down" | "flat") => ({
      text: "x",
      tone,
      direction,
    });
    const of = (c: HomeTile["change"]) => homeBrief({ ...calm, tiles: [tile("ca-mois", { change: c })] })[0]!;
    expect(of(change("bad", "down"))).toMatchObject({
      tone: "warning",
      text: "Ventes de décembre en baisse sur l'an dernier (x).",
    });
    expect(of(change("neutral", "flat")).text).toContain("même niveau");
    expect(homeBrief({ ...calm, away: 1, tiles: [] })[0]).toMatchObject({
      tone: "warning",
      text: "1 personne au planning d'aujourd'hui est absente.",
    });
    const day = homeBrief({ ...calm, urgent: { count: 1, first: "A" }, openShifts: 2, lateDeliveries: 1, tiles: [] });
    expect(day.map((l) => l.text)).toEqual([
      "Une tâche urgente : « A ».",
      "2 shifts à pourvoir aujourd'hui.",
      "1 livraison en retard.",
    ]);
  });
});

describe("Accueil › Personnaliser", () => {
  it("tout est affiché par défaut ; une clé inconnue ou d'une autre origine ne masque rien", () => {
    expect(hiddenItems(null).size).toBe(0);
    expect(
      hiddenItems([
        { key: "courbe", visible: false },
        { key: "accueil:inconnu", visible: false },
      ]).size,
    ).toBe(0);
  });
  it("masque ce qui n'est pas coché et garde les blocs de l'ancien centre de commande", () => {
    const blocks = mergeHomeItems(
      [
        { key: "courbe", visible: false },
        { key: "accueil:bref", visible: false },
      ],
      ["bref", "pirate"],
    );
    expect(blocks[0]).toEqual({ key: "courbe", visible: false });
    expect(blocks.some((b) => b.key.includes("pirate"))).toBe(false);
    expect(hiddenItems(blocks).size).toBe(HOME_ITEMS.length - 1);
    expect(hiddenItems(blocks).has("bref")).toBe(false);
  });
});

describe("Accueil › documents et liste vide", () => {
  const doc = (id: string, state: string, expiresOn: string | null, noticeOn: string | null = null): DueDocument => ({
    id,
    title: `Doc ${id}`,
    expiresOn,
    noticeOn,
    establishmentId: "e1",
    establishment: "Café",
    due: { state, days: null },
  });
  it("document échu = urgent, bientôt = cette semaine, préavis nommé", () => {
    const t = fromDueDocuments(
      [doc("1", "expired", "2026-12-01"), doc("2", "soon", "2027-01-05"), doc("3", "ok", "2027-09-01", "2026-12-30")],
      (d) => d.establishment,
    );
    expect(t.map((x) => [x.level, x.title, x.date])).toEqual([
      ["urgent", "Document échu : Doc 1", "2026-12-01"],
      ["semaine", "À renouveler : Doc 2", "2027-01-05"],
      ["semaine", "Préavis à décider : Doc 3", "2026-12-30"],
    ]);
    expect(t[0]!.detail).toBe("depuis le 01/12/2026 · Café");
    expect(t[0]!.href).toBe("/administratif/documents?e=e1&doc=1");
  });
  it("au-delà de deux, une seule ligne", () => {
    const t = fromDueDocuments(
      [1, 2, 3].map((n) => doc(String(n), "expired", "2026-12-01")),
      () => null,
    );
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({
      title: "3 documents échus",
      minutes: 30,
      detail: "Doc 1, Doc 2…",
      href: "/administratif/documents",
    });
  });
  it("« rien à faire » seulement quand tout a été lu, pour quelqu'un qui peut agir", () => {
    expect(emptyTodoMessage(["haccp", "rh"], [])).toMatchObject({
      ok: true,
      text: "Aucune tâche ne vous attend. Modules vérifiés : HACCP, RH & Planning.",
    });
    expect(emptyTodoMessage(["haccp"], [], true)).toMatchObject({ ok: false, title: "Aucune tâche pour l'instant" });
    // C08-249 : sans restaurant, rien n'a été lu ; « Tout est à jour » serait faux.
    expect(emptyTodoMessage(["haccp"], [], false, 0)).toMatchObject({
      ok: false,
      title: "Aucun restaurant ouvert pour vous",
    });
    expect(emptyTodoMessage(["haccp"], [], false, 0).text).toContain("Demandez à la direction");
    expect(emptyTodoMessage(["haccp"], [], true, 0, true).text).toContain("Créez votre restaurant");
    // C07-174 : seul celui qui peut créer un restaurant reçoit le lien vers la page.
    expect(emptyTodoMessage(["haccp"], [], true, 0, true).lien?.href).toBe("/administration");
    expect(emptyTodoMessage(["haccp"], [], false, 0).lien).toBeUndefined();
    expect(emptyTodoMessage([], [], false, 0).title).toBe("Aucun restaurant ouvert pour vous");
    expect(emptyTodoMessage([], []).title).toBe("Aucune tâche pour votre accès");
    expect(emptyTodoMessage(["haccp", "rh"], ["haccp"])).toMatchObject({ ok: false, title: "Liste incomplète" });
  });
  it("dernier jour reçu d'un autre mois : le mois est écrit (tour 29)", () => {
    expect(pastDay("2026-12-21", "2026-12-24")).toBe("lundi 21");
    expect(pastDay("2026-12-23", "2027-01-02")).toBe("mercredi 23 déc.");
    expect(pastDay("2025-12-24", "2026-12-24")).toBe("mercredi 24 déc.");
  });
  it("ventes arrêtées : « En bref » le dit avec la date (tour 29)", () => {
    const lines = homeBrief({
      urgent: { count: 0, first: null },
      openShifts: 0,
      away: 0,
      lateDeliveries: 0,
      tiles: [],
      monthName: "février",
      lastSale: "2026-12-23",
    });
    expect(lines).toEqual([
      expect.objectContaining({ key: "ventes-arret", text: "Aucune vente reçue depuis le 23 décembre 2026." }),
    ]);
  });
  it("dates en français", () => {
    expect(frDate("2026-12-23", "long")).toBe("mercredi 23 décembre");
    expect(frDate("2026-12-21", "jour")).toBe("lundi 21");
    // Tour 2 : le premier du mois et les mois à voyelle.
    expect(frDate("2026-12-01", "court")).toBe("1er déc.");
    expect(frDate("2026-12-01", "long")).toBe("mardi 1er décembre");
    expect(frDate("2027-01-01", "jour")).toBe("vendredi 1er");
    expect(frDate("2026-12-11", "court")).toBe("11 déc.");
    expect(["avril", "août", "octobre", "mai", "décembre"].map(deMois)).toEqual([
      "d'avril",
      "d'août",
      "d'octobre",
      "de mai",
      "de décembre",
    ]);
  });
});

describe("accueil › chiffres clés : dits simplement (tour 43)", () => {
  it("chaque case a sa phrase, sans signe de calcul ni mot de comptable (C08-151)", () => {
    for (const { key } of HOME_TILES) {
      expect(TILE_MEANING[key], key).toMatch(/^\p{Lu}.{20,}\.$/u);
      expect(TILE_MEANING[key], key).not.toMatch(/Σ|÷|×|\bHT\b|\bCA\b|J − 364|prorat|écart type|plancher/);
    }
  });
  it("le jour férié d'abord, sinon l'événement commun à tous les restaurants (C08-155)", () => {
    const place = (publicHoliday: string | null, ...labels: string[]) => ({
      context: { publicHoliday, events: labels.map((label) => ({ label })) },
    });
    expect(dayOccasion([])).toBeNull();
    expect(dayOccasion([place(null)])).toBeNull();
    expect(dayOccasion([place("Noël", "Marché de Noël")])).toBe("Noël");
    expect(dayOccasion([place(null, "Marché de Noël")])).toBe("Marché de Noël");
    expect(dayOccasion([place(null, "Marché", "Concert"), place(null, "Concert")])).toBe("Concert");
    expect(dayOccasion([place(null, "Marché"), place(null)])).toBeNull();
    expect(dayOccasion([place(null, "x".repeat(90))])).toHaveLength(40);
  });
});
