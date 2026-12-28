import { describe, expect, it } from "vitest";
import {
  detectSubscriptions,
  subscriptionDueSoon,
  subscriptionTotals,
  type DeclaredCharge,
  type Payment,
} from "@/lib/finance/subscriptions";

/** Abonnements : rythme, montant, retard et doublons, à chaque limite. Données fictives, attendus calculés à la main. */
const paiement = (date: string, ht = "100", o: Partial<Payment> = {}): Payment => ({
  key: "net",
  label: "Internet Fictif",
  date,
  ht,
  ttc: ht,
  source: "facture",
  establishmentId: "r1",
  ...o,
});
const jour = (depart: string, n: number) =>
  new Date(Date.parse(`${depart}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Paiements espacés des nombres de jours donnés, depuis le 1er janvier 2026. */
const serie = (ecarts: number[], hts: string[] = []) => {
  let d = "2026-01-01";
  return [d, ...ecarts.map((e) => (d = jour(d, e)))].map((x, i) => paiement(x, hts[i] ?? "100"));
};
const dernier = (p: Payment[]) => p.at(-1)!.date;
const lire = (p: Payment[], today = dernier(p), declared: DeclaredCharge[] = []) =>
  detectSubscriptions(p, declared, today);

describe("rythme reconnu", () => {
  it.each([
    [25, null],
    [26, "monthly"],
    [35, "monthly"],
    [36, null],
    [83, null],
    [84, "quarterly"],
    [97, "quarterly"],
    [98, null],
  ])("trois paiements espacés de %i jours : %s", (ecart, attendu) => {
    expect(lire(serie([ecart, ecart]))[0]?.frequency ?? null).toBe(attendu);
  });
  it.each([
    [349, null],
    [350, "yearly"],
    [380, "yearly"],
    [381, null],
  ])("deux paiements espacés de %i jours : %s", (ecart, attendu) => {
    expect(lire(serie([ecart]))[0]?.frequency ?? null).toBe(attendu);
  });
  it("deux paiements ne suffisent pas au mois ni au trimestre", () => {
    expect(lire(serie([30]))).toEqual([]);
    expect(lire(serie([90]))).toEqual([]);
  });
  it("un écart irrégulier sur cinq est accepté, un sur quatre non", () => {
    expect(lire(serie([30, 30, 10, 30, 30]))).toHaveLength(1);
    expect(lire(serie([30, 30, 10, 30]))).toEqual([]);
  });
  it("montant stable : chacun à 20 % au plus de la médiane", () => {
    expect(lire(serie([30, 30], ["100", "100", "120"]))).toHaveLength(1);
    expect(lire(serie([30, 30], ["100", "100", "80"]))).toHaveLength(1);
    expect(lire(serie([30, 30], ["100", "100", "120.01"]))).toEqual([]);
    // Nombre pair : médiane au milieu, (100 + 140) / 2 = 120, donc de 96 à 144.
    expect(lire(serie([30, 30, 30], ["100", "140", "100", "140"]))).toHaveLength(1);
    expect(lire(serie([30, 30, 30], ["95", "140", "100", "140"]))).toEqual([]);
  });
  it("paiements futurs, nuls ou de plus de 26 mois : ignorés", () => {
    const p = serie([30, 30]);
    expect(lire(p, jour(dernier(p), -1))).toEqual([]);
    expect(lire([p[0]!, paiement(p[1]!.date, "0"), p[2]!])).toEqual([]);
    // Premier paiement le 1er janvier 2026 : encore lu le 1er mars 2028, plus le 2.
    const an = [paiement("2026-01-01"), paiement("2027-01-01")];
    expect(lire(an, "2028-03-01")).toHaveLength(1);
    expect(lire(an, "2028-03-02")).toEqual([]);
  });
});

describe("coût, hausse et retard", () => {
  it("trimestre à 100 € : 33,33 € par mois et 400 € par an, sans passer par l'arrondi", () => {
    expect(lire(serie([90, 90]))[0]).toMatchObject({ monthlyHt: "33.33", yearlyHt: "400.00", occurrences: 3 });
  });
  it("hausse en %, une décimale ; ni baisse ni prix égal", () => {
    const hausse = (a: string, b: string) => lire(serie([30, 30], [a, a, b]))[0]!.increasePct;
    expect([hausse("90", "100"), hausse("100", "100"), hausse("100", "90")]).toEqual(["11.1", null, null]);
  });
  it("à vérifier plus de 15 jours après l'échéance", () => {
    // Paiements les 1er janvier, 31 janvier et 2 mars : prochain le 2 avril.
    const p = serie([30, 30]);
    expect(lire(p)[0]!.nextDate).toBe("2026-04-02");
    expect(lire(p, "2026-04-17")[0]!.status).toBe("actif");
    expect(lire(p, "2026-04-18")[0]!.status).toBe("a_verifier");
  });
  it("bientôt dû : d'aujourd'hui à 7 jours, bornes comprises, jamais s'il est à vérifier", () => {
    const s = lire(serie([30, 30]))[0]!;
    const du = (today: string) => subscriptionDueSoon(s, today);
    expect([du("2026-03-25"), du("2026-03-26"), du("2026-04-02"), du("2026-04-03")]).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect(subscriptionDueSoon({ ...s, status: "a_verifier" }, "2026-04-02")).toBe(false);
    expect(subscriptionDueSoon({ ...s, nextDate: null }, "2026-04-02")).toBe(false);
  });
});

describe("plusieurs restaurants", () => {
  it("deux paiements le même jour s'additionnent et gardent les deux restaurants", () => {
    const p = serie([30, 30]).flatMap((x) => [x, { ...x, ht: "50", ttc: "60", establishmentId: "r2" }]);
    expect(lire(p)[0]).toMatchObject({
      lastHt: "150.00",
      lastTtc: "160.00",
      occurrences: 3,
      establishmentIds: ["r1", "r2"],
    });
  });
  it("débités à deux dates différentes : un abonnement par restaurant", () => {
    const p = serie([30, 30]).flatMap((x) => [x, { ...x, date: jour(x.date, 14), establishmentId: "r2" }]);
    expect(lire(p).map((s) => [s.key, s.establishmentIds])).toEqual([
      ["net:r1", ["r1"]],
      ["net:r2", ["r2"]],
    ]);
  });
});

describe("charges déclarées", () => {
  const loyer = (o: Partial<DeclaredCharge> = {}): DeclaredCharge => ({
    id: "c1",
    label: "Internet",
    supplier: null,
    category: "telecom_software",
    recurrence: "monthly",
    amountHt: "100",
    amountTtc: "120",
    start: "2026-01-31",
    until: null,
    establishmentId: "r1",
    ...o,
  });
  const seule = (o: Partial<DeclaredCharge>, today: string) => detectSubscriptions([], [loyer(o)], today)[0];
  it("échéances comptées depuis la première, sans dériver après février", () => {
    expect(seule({}, "2026-03-30")).toMatchObject({ lastDate: "2026-02-28", nextDate: "2026-03-31", occurrences: 2 });
    expect(seule({}, "2026-03-31")).toMatchObject({ lastDate: "2026-03-31", nextDate: "2026-04-30", occurrences: 3 });
  });
  it("commence aujourd'hui : comptée ; demain : pas encore ; finie hier : plus", () => {
    expect(seule({}, "2026-01-31")).toMatchObject({ occurrences: 1 });
    expect(seule({}, "2026-01-30")).toBeUndefined();
    expect(seule({ until: "2026-02-10" }, "2026-02-10")).toMatchObject({ nextDate: null, endsOn: "2026-02-10" });
    expect(seule({ until: "2026-02-10" }, "2026-02-11")).toBeUndefined();
    expect(seule({ until: "2026-02-28" }, "2026-02-10")!.nextDate).toBe("2026-02-28");
    expect(seule({ recurrence: "none" }, "2026-02-10")).toBeUndefined();
  });
  it("déjà vue dans les factures du même fournisseur : comptée une fois, avec sa catégorie", () => {
    const p = serie([30, 30]);
    const avec = (o: Partial<DeclaredCharge>) => lire(p, dernier(p), [loyer({ supplier: "INTERNET FICTIF", ...o })]);
    expect(avec({})).toHaveLength(1);
    expect(avec({})[0]).toMatchObject({ origin: "facture", category: "telecom_software" });
    // Facture à 100 € : même abonnement jusqu'à 125 € déclarés (20 % de 125 = 25), plus au-delà.
    expect(avec({ amountHt: "125" })).toHaveLength(1);
    expect(avec({ amountHt: "125.01" })).toHaveLength(2);
    for (const autre of [
      { establishmentId: "r2" },
      { recurrence: "quarterly" },
      { supplier: "Autre Fournisseur" },
      { supplier: null },
    ])
      expect(avec(autre), JSON.stringify(autre)).toHaveLength(2);
  });
  it("totaux : actifs seulement ; les plus chers à l'année d'abord", () => {
    const vieux = serie([30, 30], ["100", "100", "110"]).map((x) => ({ ...x, key: "vieux", label: "Ancien" }));
    const list = detectSubscriptions(
      vieux,
      [
        loyer({ id: "a", label: "Zoé", amountHt: "10" }),
        loyer({ id: "b", label: "Alarme", amountHt: "10" }),
        loyer({ id: "c", label: "Caisse", amountHt: "50.50" }),
      ],
      "2026-06-01",
    );
    expect(list.map((s) => s.label)).toEqual(["Ancien", "Caisse", "Alarme", "Zoé"]);
    expect(subscriptionTotals(list)).toEqual({
      count: 3,
      monthlyHt: "70.50",
      yearlyHt: "846.00",
      toCheck: 1,
      increases: 1,
    });
  });
});
