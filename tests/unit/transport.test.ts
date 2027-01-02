import { describe, expect, it } from "vitest";
import {
  duplicates,
  employeeMonthState,
  holderMatches,
  monthAmount,
  monthsCovered,
  partTimeFactor,
  passCostForMonth,
  payrollText,
  mergeReadPass,
  readPassText,
  phraseExoneration,
  ruleFor,
  validatePassInput,
  type TransportPass,
} from "@/lib/team/transport";

const pass = (
  p: Partial<TransportPass> & Pick<TransportPass, "kind" | "amount" | "coverStart" | "coverEnd">,
): TransportPass => ({
  id: p.id ?? Math.random().toString(36).slice(2),
  employeeId: "e1",
  employerRatePct: "50",
  review: "valide",
  ...p,
});
const H = 60;

describe("transport : part du titre dans le mois (R3261-4)", () => {
  it("Navigo mois : tout le prix au mois validé", () => {
    const p = pass({ kind: "navigo_mois", amount: "90.80", coverStart: "2026-12-01", coverEnd: "2026-12-31" });
    expect(passCostForMonth(p, "2026-12").toFixed()).toBe("90.80");
    expect(passCostForMonth(p, "2027-01").toFixed()).toBe("0.00");
  });
  it("titre annuel : 1/12 chaque mois sur la période d'utilisation (exemple Service-Public 1 200 € → 50 €)", () => {
    const p = pass({ kind: "navigo_annuel", amount: "1200", coverStart: "2026-03-15", coverEnd: "2027-03-14" });
    expect(monthsCovered(p.coverStart, p.coverEnd)).toBe(12);
    expect(passCostForMonth(p, "2026-03").toFixed()).toBe("100.00");
    expect(passCostForMonth(p, "2027-02").toFixed()).toBe("100.00");
    // Mars 2027 : quelques jours couverts mais les 12 parts sont déjà comptées.
    expect(passCostForMonth(p, "2027-03").toFixed()).toBe("0.00");
    const total = [
      "2026-03",
      "2026-04",
      "2026-05",
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
      "2027-03",
    ]
      .map((m) => monthAmount([p], m, 35 * H).employer.toFixed())
      .reduce((s, v) => s + Number(v), 0);
    expect(total).toBe(600);
  });
  it("Navigo semaine : rattaché au mois de son premier jour", () => {
    const p = pass({ kind: "navigo_semaine", amount: "31.60", coverStart: "2026-12-28", coverEnd: "2027-01-03" });
    expect(passCostForMonth(p, "2026-12").toFixed()).toBe("31.60");
    expect(passCostForMonth(p, "2027-01").toFixed()).toBe("0.00");
  });
});

describe("transport : temps partiel (R3261-9)", () => {
  it("mi-temps ou plus = prise en charge d'un temps plein", () => {
    expect(partTimeFactor(35 * H)).toBe("1");
    expect(partTimeFactor(17.5 * H)).toBe("1");
    expect(partTimeFactor(24 * H)).toBe("1");
  });
  it("en dessous du mi-temps : au prorata de la moitié (exemple Service-Public 7 h → 40 %)", () => {
    expect(partTimeFactor(7 * H)).toBe("0.4");
    const p = pass({ kind: "navigo_mois", amount: "90.80", coverStart: "2026-12-01", coverEnd: "2026-12-31" });
    const m = monthAmount([p], "2026-12", 7 * H);
    // 90,80 × 50 % × 40 % = 18,16 €
    expect(m.employer.toFixed()).toBe("18.16");
    expect(payrollText(m, [p])).toContain("40 %");
  });
  it("durée conventionnelle plus courte que la durée légale : la moitié de celle-ci", () => {
    expect(partTimeFactor(16 * H, 32 * H)).toBe("1");
  });
});

describe("transport : montant du mois", () => {
  const navigo = pass({
    id: "a",
    kind: "navigo_mois",
    amount: "90.80",
    coverStart: "2026-12-01",
    coverEnd: "2026-12-31",
  });
  it("50 % obligatoire, arrondi au centime", () => {
    const m = monthAmount([navigo], "2026-12", 39 * H);
    expect(m.employer.toFixed()).toBe("45.40");
    expect(m.mandatory.toFixed()).toBe("45.40");
    expect(m.extra.toFixed()).toBe("0.00");
  });
  it("prise en charge d'entreprise au-delà de 50 % : distinguée, plafond d'exonération 2026 à 75 %", () => {
    const m = monthAmount([{ ...navigo, employerRatePct: "80" }], "2026-12", 35 * H);
    expect(m.employer.toFixed()).toBe("72.64");
    expect(m.mandatory.toFixed()).toBe("45.40");
    expect(m.extra.toFixed()).toBe("27.24");
    // 80 % − 75 % = 5 % de 90,80 = 4,54 €
    expect(m.overExemption?.toFixed()).toBe("4.54");
  });
  it("plafond d'exonération : 75 % encore en 2027, null en 2028 (loi pas encore votée), jamais inventé", () => {
    const on = (y: string) =>
      pass({
        kind: "navigo_mois",
        amount: "92",
        employerRatePct: "80",
        coverStart: `${y}-01-01`,
        coverEnd: `${y}-01-31`,
      });
    // 80 % − 75 % = 5 % de 92 = 4,60 €
    expect(monthAmount([on("2027")], "2027-01", 35 * H).overExemption?.toFixed()).toBe("4.60");
    expect(monthAmount([on("2028")], "2028-01", 35 * H).overExemption).toBeNull();
    expect(ruleFor("2028-02-01").exemptMaxRatePct).toBeNull();
  });
  it("un titre à vérifier ou refusé ne compte jamais", () => {
    expect(monthAmount([{ ...navigo, review: "a_verifier" }], "2026-12", 35 * H).employer.isZero()).toBe(true);
    expect(monthAmount([{ ...navigo, review: "refuse" }], "2026-12", 35 * H).employer.isZero()).toBe(true);
  });
  it("double saisie du même mois : comptée une seule fois", () => {
    const twice = [navigo, { ...navigo, id: "b" }];
    expect(duplicates(twice)).toEqual([{ passId: "a", duplicateId: "b", reason: "meme_periode" }]);
    expect(monthAmount(twice, "2026-12", 35 * H).employer.toFixed()).toBe("45.40");
  });
  it("CA02-91 : même fichier pour deux mois séparés, chaque titre vérifié est payé et le fichier est signalé", () => {
    const a = { ...navigo, fileHash: "h1" },
      b = pass({
        id: "c",
        kind: "navigo_mois",
        amount: "90.80",
        coverStart: "2027-01-01",
        coverEnd: "2027-01-31",
        fileHash: "h1",
      });
    expect(duplicates([a, b])[0]?.reason).toBe("fichier_reutilise");
    expect(monthAmount([a, b], "2026-12", 35 * H).employer.toFixed()).toBe("45.40");
    expect(monthAmount([a, b], "2027-01", 35 * H).employer.toFixed()).toBe("45.40");
    expect(monthAmount([a, { ...b, review: "a_verifier" }], "2027-01", 35 * H).employer.isZero()).toBe(true);
    const state = (month: string) => employeeMonthState({ passes: [a, b], month, today: "2026-12-26", active: true });
    expect(state("2026-12").issues).toEqual(["Même fichier que le titre du 01/01/2027 : à contrôler"]);
    expect(state("2027-01").issues).toEqual(["Même fichier que le titre du 01/12/2026 : à contrôler"]);
    // L'échéance de décembre est celle de décembre.
    expect(state("2026-12").coveredUntil).toBe("2026-12-31");
    expect(state("2027-01").coveredUntil).toBe("2027-01-31");
  });
  it("même fichier déposé deux fois pour le même mois : payé une fois, signalé ce mois-là seulement", () => {
    const twice = [
      { ...navigo, fileHash: "h1" },
      { ...navigo, id: "b", fileHash: "h1" },
    ];
    expect(duplicates(twice)[0]?.reason).toBe("meme_fichier");
    expect(monthAmount(twice, "2026-12", 35 * H).employer.toFixed()).toBe("45.40");
    const state = (month: string) => employeeMonthState({ passes: twice, month, today: "2027-01-05", active: true });
    expect(state("2026-12").issues).toEqual(["Même justificatif déposé deux fois"]);
    expect(state("2027-01").issues).toEqual(["Aucun justificatif pour janvier 2027"]);
  });
  it("C02-145 : la même semaine photographiée deux fois n'est payée qu'une fois", () => {
    const week = (id: string, coverStart: string, coverEnd: string, kind: TransportPass["kind"] = "navigo_semaine") =>
      pass({ id, kind, amount: "32.40", coverStart, coverEnd, fileHash: id });
    const a = week("a", "2026-12-07", "2026-12-13");
    const twice = [a, week("b", "2026-12-07", "2026-12-13")];
    expect(duplicates(twice)[0]?.reason).toBe("meme_periode");
    expect(monthAmount(twice, "2026-12", 35 * H).employer.toFixed()).toBe("16.20");
    // Semaines qui se suivent, ou qui se touchent d'un jour : deux titres.
    for (const next of [week("c", "2026-12-14", "2026-12-20"), week("d", "2026-12-13", "2026-12-19")]) {
      expect(duplicates([a, next])).toEqual([]);
      expect(monthAmount([a, next], "2026-12", 35 * H).employer.toFixed()).toBe("32.40");
    }
  });
  it("C02-146 : annuel déjà renouvelé quelques jours avant la fin du précédent, plus de rappel", () => {
    const old = pass({ kind: "navigo_annuel", amount: "960", coverStart: "2026-01-05", coverEnd: "2027-01-04" });
    const next = pass({ kind: "navigo_annuel", amount: "980", coverStart: "2027-01-01", coverEnd: "2027-12-31" });
    const at = (passes: TransportPass[]) =>
      employeeMonthState({ passes, month: "2026-12", today: "2026-12-20", active: true });
    expect(at([old])).toMatchObject({ status: "expire_bientot", needsUpload: true });
    expect(at([old, next])).toMatchObject({ status: "valide", needsUpload: false });
  });
  it("C02-035 : un doublon encore à vérifier n'annule pas le titre validé, quel que soit l'ordre de lecture", () => {
    const pending = { ...navigo, id: "p", review: "a_verifier" as const };
    for (const list of [
      [pending, navigo],
      [navigo, pending],
    ])
      expect(monthAmount(list, "2026-12", 35 * H).employer.toFixed()).toBe("45.40");
  });
  it("C02-035 : annuel renouvelé avant la fin du précédent, chaque mois est payé une fois", () => {
    const old = pass({
      id: "o",
      kind: "navigo_annuel",
      amount: "960",
      coverStart: "2025-03-15",
      coverEnd: "2026-03-14",
    });
    const next = pass({
      id: "n",
      kind: "navigo_annuel",
      amount: "1200",
      coverStart: "2026-03-10",
      coverEnd: "2027-03-09",
    });
    const pay = (m: string) => monthAmount([next, old], m, 35 * H).employer.toFixed();
    expect(["2026-02", "2026-03", "2026-04", "2027-02"].map(pay)).toEqual(["40.00", "50.00", "50.00", "50.00"]);
  });
  it("C02-036 : Navigo et train le même mois, Navigo annuel et Vélib' : deux titres différents, tous deux payés", () => {
    const train = pass({
      id: "t",
      kind: "train_abonnement",
      amount: "100",
      coverStart: "2026-12-01",
      coverEnd: "2026-12-31",
    });
    expect(duplicates([navigo, train])).toEqual([]);
    expect(monthAmount([navigo, train], "2026-12", 35 * H).employer.toFixed()).toBe("95.40");
  });
  it("Navigo + vélo public sur le même mois : les deux sont pris en charge", () => {
    const velo = pass({
      id: "v",
      kind: "velo_public",
      amount: "37.20",
      coverStart: "2026-01-01",
      coverEnd: "2026-12-31",
    });
    const m = monthAmount([navigo, velo], "2026-12", 35 * H);
    // 45,40 + 37,20 / 12 × 50 % = 45,40 + 1,55
    expect(m.employer.toFixed()).toBe("46.95");
    expect(payrollText(m, [navigo, velo])).toContain("= 46,95 €");
  });
});

describe("transport : état du dossier", () => {
  it("C02-164 : premier justificatif refusé, un nouveau est attendu au lieu de « non concerné »", () => {
    const month = { coverStart: "2026-12-01", coverEnd: "2026-12-31" };
    const refused = pass({ id: "r", kind: "navigo_mois", amount: "90.80", review: "refuse", ...month });
    const at = (passes: TransportPass[], extra: { month?: string; optedOutFrom?: string } = {}) =>
      employeeMonthState({ passes, month: "2026-12", today: "2026-12-20", active: true, ...extra });
    expect(at([refused])).toMatchObject({
      status: "manquant",
      needsUpload: true,
      issues: ["Justificatif refusé : un nouveau est attendu"],
    });
    // Un autre envoi, validé ou à vérifier, prend le dessus ; « je n'ai plus d'abonnement » aussi.
    expect(at([refused, { ...refused, id: "v", review: "valide" }]).status).toBe("valide");
    expect(at([refused, { ...refused, id: "p", review: "a_verifier" }]).status).toBe("a_verifier");
    expect(at([refused], { optedOutFrom: "2026-12-01" }).status).toBe("non_concerne");
    // Le refus ne parle que de son mois.
    expect(at([refused], { month: "2026-11" }).status).toBe("non_concerne");
  });
  const annual = pass({
    id: "y",
    kind: "navigo_annuel",
    amount: "1000",
    coverStart: "2026-01-01",
    coverEnd: "2026-12-31",
  });
  it("annuel valide : aucune relance mensuelle", () => {
    const s = employeeMonthState({ passes: [annual], month: "2026-06", today: "2026-06-10", active: true });
    expect(s.status).toBe("valide");
    expect(s.needsUpload).toBe(false);
  });
  it("annuel qui finit dans moins de 30 jours sans suivant : expire bientôt, demande ciblée", () => {
    const s = employeeMonthState({ passes: [annual], month: "2026-12", today: "2026-12-10", active: true });
    expect(s.status).toBe("expire_bientot");
    expect(s.needsUpload).toBe(true);
  });
  it("annuel renouvelé : plus d'alerte", () => {
    const next = pass({
      id: "z",
      kind: "navigo_annuel",
      amount: "1010",
      coverStart: "2027-01-01",
      coverEnd: "2027-12-31",
      review: "a_verifier",
    });
    const s = employeeMonthState({ passes: [annual, next], month: "2026-12", today: "2026-12-10", active: true });
    expect(s.status).toBe("valide");
  });
  it("annuel terminé : expiré le mois suivant", () => {
    const s = employeeMonthState({ passes: [annual], month: "2027-01", today: "2027-01-05", active: true });
    expect(s.status).toBe("expire");
    expect(s.needsUpload).toBe(true);
  });
  it("Navigo mois : mois suivant sans justificatif = manquant", () => {
    const dec = pass({ kind: "navigo_mois", amount: "90.80", coverStart: "2026-11-01", coverEnd: "2026-11-30" });
    const s = employeeMonthState({ passes: [dec], month: "2026-12", today: "2026-12-05", active: true });
    expect(s.status).toBe("manquant");
    expect(s.issues[0]).toContain("décembre 2026");
  });
  it("mois futur : manquant mais pas encore de relance", () => {
    const dec = pass({ kind: "navigo_mois", amount: "90.80", coverStart: "2026-12-01", coverEnd: "2026-12-31" });
    const s = employeeMonthState({ passes: [dec], month: "2027-02", today: "2026-12-20", active: true });
    expect(s.needsUpload).toBe(false);
  });
  it("justificatif déposé, pas encore vérifié : à vérifier", () => {
    const p = pass({
      kind: "navigo_mois",
      amount: "90.80",
      coverStart: "2026-12-01",
      coverEnd: "2026-12-31",
      review: "a_verifier",
    });
    expect(employeeMonthState({ passes: [p], month: "2026-12", today: "2026-12-05", active: true }).status).toBe(
      "a_verifier",
    );
  });
  it("jamais de titre, ou déclaré sans abonnement : non concerné", () => {
    expect(employeeMonthState({ passes: [], month: "2026-12", today: "2026-12-05", active: true }).status).toBe(
      "non_concerne",
    );
    const old = pass({ kind: "navigo_mois", amount: "90.80", coverStart: "2026-10-01", coverEnd: "2026-10-31" });
    expect(
      employeeMonthState({
        passes: [old],
        month: "2026-12",
        today: "2026-12-05",
        active: true,
        optedOutFrom: "2026-11-15",
      }).status,
    ).toBe("non_concerne");
  });
});

describe("transport : saisie et lecture d'un justificatif", () => {
  it("refuse un taux sous 50 % et des dates incohérentes", () => {
    expect(
      validatePassInput({
        kind: "navigo_mois",
        amount: "90.80",
        coverStart: "2026-12-01",
        coverEnd: "2026-12-31",
        employerRatePct: "40",
      }),
    ).toContain("La prise en charge ne peut pas être inférieure à 50 % (art. R3261-1).");
    expect(
      validatePassInput({
        kind: "navigo_mois",
        amount: "90.80",
        coverStart: "2026-12-01",
        coverEnd: "2027-03-01",
        employerRatePct: "50",
      }),
    ).toContain("Un titre mensuel couvre un mois au plus.");
    expect(
      validatePassInput({
        kind: "navigo_annuel",
        amount: "1000",
        coverStart: "2026-01-01",
        coverEnd: "2026-12-31",
        employerRatePct: "50",
      }),
    ).toEqual([]);
  });
  it("lit type, montant et période d'une attestation, sans rien valider", () => {
    const r = readPassText(
      "Attestation Navigo Annuel — Titulaire : Camille Martin né le 01/02/1990 du 01/01/2026 au 31/12/2026 Montant 1 000,00 €",
    );
    expect(r).toMatchObject({
      kind: "navigo_annuel",
      amount: "1000.00",
      coverStart: "2026-01-01",
      coverEnd: "2026-12-31",
    });
    expect(holderMatches(r.holder, "Camille", "Martin")).toBe(true);
    expect(holderMatches("Jean Dupont", "Camille", "Martin")).toBe(false);
    expect(holderMatches(undefined, "Camille", "Martin")).toBeNull();
  });
  it("plusieurs montants différents : aucun n'est proposé", () => {
    expect(readPassText("Navigo mois 90,80 € remise 10,00 €").amount).toBeUndefined();
  });
  it("dépôt par le salarié : une attestation annuelle garde ses dates, pas celles du mois proposé", () => {
    const read = readPassText("Attestation Navigo Annuel du 01/01/2026 au 31/12/2026 Montant 1 000,00 €");
    const form = { kind: "navigo_mois", amount: "", coverStart: "2026-12-01", coverEnd: "2026-12-31" };
    expect(mergeReadPass(form, read, "2026-12")).toEqual({
      kind: "navigo_annuel",
      amount: "1000,00",
      coverStart: "2026-01-01",
      coverEnd: "2026-12-31",
    });
    // Ce que le salarié a changé lui-même reste.
    const typed = { kind: "navigo_semaine", amount: "32,40", coverStart: "2026-12-07", coverEnd: "2026-12-13" };
    expect(mergeReadPass(typed, read, "2026-12")).toEqual(typed);
    // Photo ou PDF illisible : rien ne change.
    expect(mergeReadPass(form, {}, "2026-12")).toEqual(form);
  });

  it("la phrase d'exonération suit l'année affichée, sans inventer un plafond", () => {
    expect(phraseExoneration("2026-12")).toBe("Exonération jusqu'à 75 % en 2026.");
    expect(phraseExoneration("2027-01")).toBe("Exonération jusqu'à 75 % en 2027.");
    expect(phraseExoneration("2028-01")).toContain("2028 non connu");
    expect(phraseExoneration("2025-12")).not.toMatch(/75/);
  });
});
