import { describe, expect, it } from "vitest";
import {
  addMonthsClamped,
  computeOperatingResult,
  expandRecurringExpense,
  firstOccurrenceEnd,
  isPurchaseLikeCategory,
  occurrence,
  type RecurringExpenseInput,
} from "@/lib/finance";
import {
  establishmentIdentityMissing,
  isValidApe,
  isValidSiren,
  isValidSiret,
  normalizeApe,
  parseIdccChoice,
  siretError,
} from "@/lib/structure/identifiers";
import { CONNECTORS, CONNECTOR_FAMILIES, connectorAvailability } from "@/lib/integrations/registry";

describe("SIRET, SIREN, APE, IDCC", () => {
  it("SIRET : 14 chiffres et clé de Luhn, espaces tolérés, exception La Poste", () => {
    expect(isValidSiret("732 082 902 00006")).toBe(true);
    expect(isValidSiret("12345678900007")).toBe(true);
    expect(isValidSiret("12345678900011")).toBe(false); // une faute de frappe change la clé
    expect(isValidSiret("1234567890001")).toBe(false);
    expect(isValidSiret("1234567890000A")).toBe(false);
    expect(isValidSiret(null)).toBe(false);
    expect(isValidSiret("35600000000048")).toBe(true); // siège de La Poste (Luhn valide)
    expect(isValidSiret("35600000012346")).toBe(true); // La Poste : somme des chiffres multiple de 5, Luhn faux
    expect(isValidSiret("35600000012345")).toBe(false);
    expect(siretError("")).toBeNull();
    expect(siretError("123")).toMatch(/14 chiffres attendus \(3 saisis\)/);
    expect(siretError("12345678900011")).toMatch(/clé de contrôle/);
    expect(isValidSiren("732829320")).toBe(true);
    expect(isValidSiren("732829321")).toBe(false);
  });

  it("APE : format NN.NNL, saisie souple normalisée", () => {
    expect(normalizeApe("5610a")).toBe("56.10A");
    expect(normalizeApe(" 56.10 A ")).toBe("56.10A");
    expect(normalizeApe("56.10A")).toBe("56.10A");
    expect(normalizeApe("561A")).toBeNull();
    expect(normalizeApe("56.101")).toBeNull();
    expect(isValidApe("56.30Z")).toBe(true);
  });

  it("IDCC : liste courte ou « autre » avec un numéro à 4 chiffres", () => {
    expect(parseIdccChoice("1979", "")).toEqual({ idcc: "1979" });
    expect(parseIdccChoice("1501", "9999")).toEqual({ idcc: "1501" });
    expect(parseIdccChoice("", "")).toEqual({ idcc: null });
    expect(parseIdccChoice("autre", "1266")).toEqual({ idcc: "1266" });
    expect(parseIdccChoice("autre", "")).toMatchObject({ error: expect.stringMatching(/numéro IDCC/) });
    expect(parseIdccChoice("autre", "12a4")).toMatchObject({ error: expect.stringMatching(/4 chiffres/) });
    expect(parseIdccChoice("hcr", "")).toMatchObject({ error: expect.any(String) });
  });
});

describe("fiche d'identité d'un établissement : même règle pour la liste de démarrage et la page", () => {
  const full = {
    siret: "12345678900007",
    apeCode: "5610A",
    idcc: "1979",
    addressLine: "1 rue Fictive",
    postalCode: "75001",
  };
  it("fiche complète, SIRET absent, SIRET à clé invalide", () => {
    expect(establishmentIdentityMissing(full)).toEqual([]);
    expect(establishmentIdentityMissing({ ...full, siret: null })).toEqual(["SIRET"]);
    expect(establishmentIdentityMissing({ ...full, siret: "12345678900011", postalCode: null })).toEqual([
      "SIRET valide",
      "adresse",
    ]);
  });
});

describe("charges récurrentes (FIN-ALLOC-003)", () => {
  const base = (over: Partial<RecurringExpenseInput> = {}): RecurringExpenseInput => ({
    id: "loyer",
    category: "rent",
    periodStart: "2026-01-01",
    periodEnd: firstOccurrenceEnd("2026-01-01", "monthly"),
    amountHt: "3000.00",
    status: "real_unvalidated",
    recurrence: "monthly",
    recurrenceUntil: null,
    ...over,
  });

  it("échéances calculées depuis l'ancre, sans dérive de fin de mois", () => {
    expect(addMonthsClamped("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsClamped("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsClamped("2026-01-31", 2)).toBe("2026-03-31");
    expect(addMonthsClamped("2026-11-15", 3)).toBe("2027-02-15");
    expect(occurrence("2026-01-31", "monthly", 1)).toEqual({ from: "2026-02-28", to: "2026-03-30" });
    expect(occurrence("2026-01-31", "monthly", 2)).toEqual({ from: "2026-03-31", to: "2026-04-29" });
    expect(firstOccurrenceEnd("2026-01-01", "quarterly")).toBe("2026-03-31");
    expect(firstOccurrenceEnd("2026-07-01", "yearly")).toBe("2027-06-30");
  });

  it("ponctuelle : rendue telle quelle ; récurrente : une échéance par mois touché", () => {
    expect(
      expandRecurringExpense(base({ recurrence: "none", periodEnd: "2026-01-31" }), {
        from: "2026-06-01",
        to: "2026-06-30",
      }),
    ).toHaveLength(1);
    const june = expandRecurringExpense(base(), { from: "2026-06-01", to: "2026-06-30" });
    expect(june).toEqual([
      {
        id: "loyer",
        category: "rent",
        periodStart: "2026-06-01",
        periodEnd: "2026-06-30",
        amountHt: "3000.00",
        status: "real_unvalidated",
      },
    ]);
    expect(expandRecurringExpense(base(), { from: "2026-05-20", to: "2026-07-10" }).map((e) => e.periodStart)).toEqual([
      "2026-05-01",
      "2026-06-01",
      "2026-07-01",
    ]);
    expect(expandRecurringExpense(base(), { from: "2025-01-01", to: "2025-12-31" })).toEqual([]);
  });

  it("prorata du moteur : 15 jours de juin = 1 500 € ; année complète = 12 × 3 000 € ; trimestre sur un mois = un tiers environ", () => {
    const run = (e: RecurringExpenseInput, from: string, to: string) =>
      computeOperatingResult({
        period: { from, to },
        sales: [],
        expenses: expandRecurringExpense(e, { from, to }),
        lastSyncAt: null,
        isDemo: false,
        now: "2026-11-29T00:00:00Z",
      }).chargesHt.value;
    expect(run(base(), "2026-06-01", "2026-06-15")).toBe("1500.00");
    expect(run(base(), "2026-01-01", "2026-12-31")).toBe("36000.00");
    // Trimestre d'avril à juin (91 jours) : 9 100 € → 100 € par jour, donc 3 000 € en avril (30 jours).
    expect(
      run(
        base({
          recurrence: "quarterly",
          periodEnd: firstOccurrenceEnd("2026-01-01", "quarterly"),
          amountHt: "9100.00",
        }),
        "2026-04-01",
        "2026-04-30",
      ),
    ).toBe("3000.00");
    // Assurance annuelle de 3 650 € du 01/01/2026 (365 jours) : 10 € par jour, 300 € en juin.
    expect(
      run(
        base({ recurrence: "yearly", periodEnd: "2026-12-31", amountHt: "3650.00", category: "insurance" }),
        "2026-06-01",
        "2026-06-30",
      ),
    ).toBe("300.00");
  });

  it("fin de récurrence : échéance coupée au prorata des jours couverts, rien après", () => {
    const e = base({ recurrenceUntil: "2026-06-10" });
    const june = expandRecurringExpense(e, { from: "2026-06-01", to: "2026-06-30" });
    expect(june).toEqual([
      {
        id: "loyer",
        category: "rent",
        periodStart: "2026-06-01",
        periodEnd: "2026-06-10",
        amountHt: "1000",
        status: "real_unvalidated",
      },
    ]);
    expect(expandRecurringExpense(e, { from: "2026-07-01", to: "2026-07-31" })).toEqual([]);
    const r = computeOperatingResult({
      period: { from: "2026-06-01", to: "2026-06-30" },
      sales: [],
      expenses: june,
      lastSyncAt: null,
      isDemo: false,
      now: "2026-11-29T00:00:00Z",
    });
    expect(r.chargesHt.value).toBe("1000.00");
    expect(r.chargesHt.evidence).toEqual(["charge:loyer"]);
    expect(() =>
      expandRecurringExpense(base({ recurrenceUntil: "2025-12-31" }), { from: "2026-01-01", to: "2026-01-31" }),
    ).toThrow(/précède/);
    // Une charge mensuelle sur un trimestre : 3 échéances, mais une seule charge comptée dans sa catégorie.
    const q = expandRecurringExpense(base({}), { from: "2026-04-01", to: "2026-06-30" });
    expect(q).toHaveLength(3);
    const rq = computeOperatingResult({
      period: { from: "2026-04-01", to: "2026-06-30" },
      sales: [],
      expenses: q,
      lastSyncAt: null,
      isDemo: false,
      now: "2026-11-29T00:00:00Z",
    });
    expect(rq.chargesByCategory.find((c) => c.category === "rent")?.entries).toBe(1);
    // Coupe non décimale (10 jours sur 31) : aucun arrondi intermédiaire à 4 décimales.
    const [cut] = expandRecurringExpense(base({ amountHt: "1000.00", recurrenceUntil: "2026-01-10" }), {
      from: "2026-01-01",
      to: "2026-01-31",
    });
    expect(cut!.amountHt.startsWith("322.580645161290322580645")).toBe(true);
  });

  it("montant non décimal refusé (aucun flottant), catégories à risque de double comptage", () => {
    expect(() =>
      expandRecurringExpense(base({ recurrenceUntil: "2026-06-10", amountHt: 0.1 as unknown as string }), {
        from: "2026-06-01",
        to: "2026-06-30",
      }),
    ).toThrow();
    expect(isPurchaseLikeCategory("food")).toBe(true);
    expect(isPurchaseLikeCategory("beverage")).toBe(true);
    expect(isPurchaseLikeCategory("rent")).toBe(false);
  });
});

describe("registre des connecteurs : familles et état honnête", () => {
  it("chaque connecteur a une famille connue ; chaque famille du filtre a au moins un connecteur", () => {
    const codes = CONNECTOR_FAMILIES.map((f) => f.code) as string[];
    for (const c of CONNECTORS) expect(codes).toContain(c.family);
    for (const f of ["caisse", "comptabilite", "banque", "email", "reservation", "reseaux"])
      expect(CONNECTORS.some((c) => c.family === f)).toBe(true);
    expect(new Set(CONNECTORS.map((c) => c.provider)).size).toBe(CONNECTORS.length);
  });

  it("« vérifié » seulement après un appel réel ; API inconnue = non disponible ; accès à demander = accès requis", () => {
    expect(CONNECTORS.filter((c) => connectorAvailability(c) === "verified").map((c) => c.provider)).toEqual([
      "gmail",
      "google_account",
    ]);
    expect(connectorAvailability(CONNECTORS.find((c) => c.provider === "cashpad")!)).toBe("access_required");
    expect(connectorAvailability(CONNECTORS.find((c) => c.provider === "pennylane")!)).toBe("to_verify");
    expect(connectorAvailability(CONNECTORS.find((c) => c.provider === "meta")!)).toBe("access_required");
    expect(connectorAvailability(CONNECTORS.find((c) => c.provider === "bank_aggregator")!)).toBe("unavailable");
  });
});
