import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { matchTransaction } from "@/lib/bank/cash-rules";
import { computeSalesDetail, type DetailLineInput } from "@/lib/finance";
import { CCP_QUESTIONS } from "@/lib/haccp/ccp";
import { buildPms, type PmsInput } from "@/lib/haccp/pms";
import { visiteBlanche, type VisiteInput } from "@/lib/haccp/visite-blanche";
import { newProductPrice, priceInItemUnit } from "@/lib/purchasing/file-unit";
import { guessProductSheet } from "@/lib/purchasing/product-images";
import { closeNames, searchRank } from "@/lib/purchasing/product-search";
import { buildSessions, longBreakSince, type ClockEventLite } from "@/lib/team/clock";
import { parseTrame, TrameError } from "@/lib/team/contract-trames";
import { legalOvers } from "@/lib/team/heures-legales";
import { rankReplacements } from "@/lib/team/replacement";
import { monthEndOf, nextMonth } from "@/lib/team/rh";
import { workPermitsSchema } from "@/lib/team/work-permits-schema";

/** Fichiers lus, contrôles et pointages : attendus calculés à la main (chantier 12, tour 162). Données fictives. */
describe("fichiers et recherche", () => {
  it("contrat Word : trop lourd une fois ouvert, abîmé, ou autre fichier, chacun avec son message", () => {
    const part = new Uint8Array(4_900_000);
    const heavy = zipSync(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`word/${i}.xml`, part])));
    const refusal = (bytes: Uint8Array) => {
      try {
        parseTrame(bytes);
      } catch (e) {
        return e instanceof TrameError ? e.message : `autre erreur : ${String(e)}`;
      }
    };
    expect(refusal(heavy)).toBe("Fichier Word trop volumineux une fois ouvert.");
    expect(refusal(strToU8("pas un zip"))).toMatch(/^Fichier Word illisible/);
    expect(refusal(zipSync({ "autre.txt": strToU8("a") }))).toBe("Ce fichier n'est pas un document Word (.docx).");
  });

  const kg = { name: "Tomate", unit: "kg" };
  it("prix du fichier : jusqu'à 30 % d'écart, c'est la même unité", () => {
    const doubt = (price: string) => priceInItemUnit(price, "zzz", kg, "10").doubt;
    expect(["13", "13.01", "7", "6.99"].map(doubt)).toEqual([false, true, false, true]);
    expect(priceInItemUnit("10", "zzz", kg, null).doubt).toBe(true);
    expect(priceInItemUnit("10", " - ", kg, null).doubt).toBe(false);
  });
  it("prix du fichier : entre le prix écrit et le prix ramené au kilo, le plus proche du dernier connu", () => {
    expect(priceInItemUnit("12", "1,2 kg", kg, "10.5")).toEqual({ price: "10", doubt: false });
    expect(priceInItemUnit("12", "1,2 kg", kg, "11.5")).toEqual({ price: "10", doubt: true });
    expect(priceInItemUnit("24", "2 kg", kg, "12")).toEqual({ price: "12", doubt: false });
  });
  it("produit à créer : prix au kilo ou à la pièce", () => {
    expect(newProductPrice("12", "100 g", "pièce")).toEqual({ unit: "kg", price: "120" });
    expect(newProductPrice("12", "", "pièce")).toEqual({ unit: "pièce", price: "12" });
    expect(guessProductSheet("Vin rouge")).toMatchObject({ category: "beverage", unit: "bouteille" });
  });

  it("recherche : le début du nom d'abord, puis un autre mot, sinon rien", () => {
    expect(["lait", "entier", "beurre", ""].map((q) => searchRank("Lait entier", null, q))).toEqual([0, 1, null, 0]);
  });
  it("noms proches : une faute jusqu'à six lettres, deux dès sept", () => {
    const close = (q: string, name: string) => closeNames([name, "Zeste"], q)?.has(name) ?? false;
    expect(close("cambon", "Jambon")).toBe(true);
    expect(close("bomme", "Pomme")).toBe(false); // première lettre fausse dans un mot court
    expect(close("pamme", "Pomme")).toBe(true);
    expect(close("jimbin", "Jambon")).toBe(false);
    expect(close("cirotti", "Carotte")).toBe(true);
    expect(close("ciratti", "Carotte")).toBe(false);
    expect(close("pome", "Pomme")).toBe(false); // quatre lettres : trop court
  });

  it("vente sans code produit : le code vient de la ligne qui le porte", async () => {
    const line = (productCode: string | null): DetailLineInput =>
      ({
        id: `l${productCode}`,
        establishmentId: "e",
        businessDate: "2026-11-03",
        ticketRef: `T${productCode}`,
        amountHt: "100.00",
        amountTtc: "110.00",
        vatRate: "10",
        vatAmount: "10.00",
        paymentMethod: null,
        covers: null,
        status: "real_unvalidated",
        batchId: "b1",
        formatVersion: 2,
        product: "Tarte",
        productCode,
      }) as DetailLineInput;
    const d = await computeSalesDetail({
      period: { from: "2026-11-01", to: "2026-11-30" },
      previousPeriod: null,
      lines: [line(" "), line("A1"), line("B2")],
      previousLines: null,
      withServerDetail: true,
      lastSyncAt: null,
      isDemo: false,
    });
    expect(d.products.rows).toHaveLength(1);
    expect(d.products.rows[0]).toMatchObject({ code: "A1" });
  });

  it("banque : deux factures aussi crédibles, de deux tiers, restent à choisir par une personne", () => {
    const inv = (ref: string, o: object) => ({
      source: "pennylane_supplier" as const,
      ref,
      number: null,
      label: null,
      thirdParty: null,
      amount: "120.00",
      date: "2026-11-01",
      dueDate: null,
      ...o,
    });
    const tx = { amount: "-120.00", date: "2026-11-20", label: "PRLV BOUCHERIE EXEMPLE FA2026123", category: null };
    const match = (...l: object[]) => matchTransaction(tx, l as never, [], new Set());
    const numbered = inv("a", { number: "FA2026123", thirdParty: "Cave Fictive" });
    const named = inv("b", { thirdParty: "Boucherie Exemple", dueDate: "2026-11-17" });
    expect(match(numbered, named)).toBeNull();
    expect(match(numbered, { ...named, dueDate: "2026-11-16" })).toMatchObject({
      confidence: "sure",
      invoice: { ref: "a" },
    });
  });
});

describe("contrôles HACCP", () => {
  const visit = (oilLastDays: number | null) =>
    visiteBlanche(
      {
        equipment: 0,
        temperatures: { done: 0, expected: 0, expectedDays: 0, missedDays: 0 },
        receptionsExpected: { done: 0, expected: 0, expectedDays: 0, missedDays: 0 },
        receptionsTotal: 1,
        receptionLastDays: 1,
        cleaningTasks: 1,
        cleaning: { done: 1, expected: 1, expectedDays: 1, missedDays: 0 },
        checklistTemplates: 1,
        checklists: { done: 1, expected: 1, expectedDays: 1, missedDays: 0 },
        fryers: 1,
        oilLastDays,
        traceLastDays: 0,
        openedExpired: 0,
        coolingLate: 0,
        coolingToEnd: 0,
        productTempsLate: 0,
        correctiveOpen: 0,
        correctiveOldestDays: null,
        pest: {
          contract: true,
          contractExpired: false,
          late: false,
          visited: true,
          scheduled: true,
          lastActivity: "aucune",
        },
        lab: { contract: true, contractExpired: false, late: false, nonConform12m: 0, visits12m: 2, overdueResults: 0 },
        pms: { validated: true, upToDate: true, reviewOverdue: false },
        training: { staff: 5, trained: 1, proven: 1 },
        thermometers: { total: 2, unreliable: 0, due: 0 },
        allergens: { dishes: 12, incomplete: 0 },
        cleaningPeriodic: { total: 2, neverDone: 0, forgotten: [] },
      } as VisiteInput,
      "",
    ).gaps.find((g) => g.id === "cuisson-huiles")?.severity;
  it("huile de friture : à revoir après 7 jours, grave après 14, ou sans aucun contrôle", () => {
    expect([7, 14, 15, null].map(visit)).toEqual([undefined, visit(8), "majeur", "majeur"]);
    expect(visit(8)).toBe("mineur");
  });

  it("plan de maîtrise sanitaire : adresse ou SIRET absents à compléter, quatre questions de l'arbre dans l'ordre", () => {
    const pms = (o: Partial<PmsInput["establishment"]>) =>
      buildPms({
        establishment: {
          name: "Brasserie Test",
          company: null,
          addressLine: "1 rue de l'Exemple",
          postalCode: "75001",
          city: "Paris",
          siret: "12345678900011",
          apeCode: null,
          ...o,
        },
        activity: null,
        profile: null,
        equipment: [],
        cleaning: [],
        checklists: [],
        coolingMethods: [],
        shelfLife: { recipes: [], items: [] },
        suppliers: [],
        pest: null,
        lab: null,
        records: [],
        corrective: { total: 0, open: 0 },
        today: "2026-12-13",
      });
    const asked = (o: Partial<PmsInput["establishment"]>) =>
      pms(o).todo.some((t) => t.text === "Adresse ou SIRET de l'établissement non renseigné.");
    expect([
      asked({}),
      asked({ siret: null }),
      asked({ addressLine: null }),
      asked({ addressLine: null, postalCode: null, city: null }),
    ]).toEqual([false, true, false, true]);
    const text = JSON.stringify(pms({}).sections);
    const places = CCP_QUESTIONS.slice(0, 4).map((q, i) => text.indexOf(JSON.stringify(`Q${i + 1} ${q}`).slice(1, -1)));
    expect(places.every((p) => p > 0)).toBe(true);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
  });
});

describe("pointages, planning et dossiers", () => {
  const at = (hour: string) => new Date(`2026-11-03T${hour}:00Z`); // heure de Paris : une heure de plus
  const e = (kind: ClockEventLite["kind"], hour: string) => ({ kind, at: at(hour) }) as ClockEventLite;
  it("deux arrivées de suite : la première reste ouverte, et c'est dit", () => {
    const r = buildSessions([e("in", "09:00"), e("in", "17:00"), e("out", "22:00")]);
    expect(r.issues).toEqual(["Arrivée à 18:00 sans départ avant", "Départ non pointé"]);
    expect(r.sessions.map((s) => s.workedMinutes)).toEqual([null, 300]);
  });
  it("pause d'une heure : signalée à 60 minutes, et quand le départ suit la reprise à 5 minutes", () => {
    const start = e("break_start", "13:00");
    expect([longBreakSince(start, at("13:59")), longBreakSince(start, at("14:00"))]).toEqual([null, "14:00"]);
    const issues = (end: string, out: string) =>
      buildSessions([e("in", "09:00"), start, e("break_end", end), e("out", out)]).issues.length;
    expect([issues("14:00", "14:05"), issues("14:00", "14:06"), issues("13:59", "14:04")]).toEqual([1, 0, 0]);
  });

  it("mineur sans deux jours de repos de suite : la limite annoncée est de 5 jours", () => {
    const day = (date: string) => ({
      date,
      minutes: 300,
      bounds: { start: new Date(`${date}T09:00:00Z`), end: new Date(`${date}T14:00:00Z`) },
    });
    const week = ["02", "04", "06", "08"].map((d) => day(`2026-11-${d}`));
    expect(legalOvers("Salle", "2009-06-01", week as never).filter((o) => o.kind === "repos_mineur")).toEqual([
      { kind: "repos_mineur", date: "2026-11-02", minutes: 4, limit: 5 },
    ]);
  });

  it("remplaçant : sans alerte d'abord, même s'il a plus d'heures dans la semaine", () => {
    const shift = (id: string, employeeId: string, date: string, startTime: string, endTime: string) => ({
      id,
      employeeId,
      team: "Salle",
      date,
      startTime,
      endTime,
      breakMinutes: 0,
    });
    const target = shift("t", "absent", "2027-01-04", "18:00", "22:00");
    const r = rankReplacements(
      target,
      "2027-01-04",
      [
        // Contrat de 3 h 30 par semaine : 4 h, c'est au-delà du dixième en plus.
        { id: "b", name: "Bruno", team: "Salle", opts: { partTime: true, contractMinutes: 210 } },
        { id: "a", name: "Zoé", team: "Salle", opts: {} },
      ],
      [shift("s", "a", "2027-01-06", "10:00", "15:00")],
      [],
    );
    expect(r.map((x) => [x.name, x.level, x.weekMinutes])).toEqual([
      ["Zoé", "ok", 300],
      ["Bruno", "warning", 0],
    ]);
  });

  it("mois suivants et fin de mois", () => {
    expect([nextMonth("2026-12"), nextMonth("2026-12", 13), nextMonth("2026-01", -1)]).toEqual([
      "2027-01",
      "2028-01",
      "2025-12",
    ]);
    expect([monthEndOf("2028-02"), monthEndOf("2026-12")]).toEqual(["2028-02-29", "2026-12-31"]);
  });

  it("autorisations de travail : longueurs, dates et type demandés, cartes vides retirées", () => {
    const ok = (o: object) => workPermitsSchema.safeParse([{ type: "Titre de séjour", ...o }]).success;
    expect([ok({ type: "x".repeat(160) }), ok({ type: "x".repeat(161) })]).toEqual([true, false]);
    expect([ok({ number: "x".repeat(40) }), ok({ number: "x".repeat(41) })]).toEqual([true, false]);
    expect([
      ok({ validFrom: "2026-01-02", expiry: "2026-01-02" }),
      ok({ validFrom: "2026-01-02", expiry: "2026-01-01" }),
    ]).toEqual([true, false]);
    for (const o of [
      { number: "1" },
      { validFrom: "2026-01-01" },
      { expiry: "2026-01-01" },
      { authorizationDate: "2026-01-01" },
    ])
      expect(ok({ ...o, type: "" }), JSON.stringify(o)).toBe(false);
    expect(workPermitsSchema.parse([{}, { pending: true }, { type: "Visa" }]).map((p) => p.type)).toEqual([
      null,
      "Visa",
    ]);
    const list = (n: number) => workPermitsSchema.safeParse(Array(n).fill({ type: "Visa" })).success;
    expect([list(10), list(11)]).toEqual([true, false]);
  });
});
