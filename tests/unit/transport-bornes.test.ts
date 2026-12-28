import { describe, expect, it } from "vitest";
import {
  addMonths,
  duplicates,
  employeeMonthState,
  holderMatches,
  mergeReadPass,
  monthAmount,
  monthLast,
  monthsCovered,
  monthTouched,
  partTimeFactor,
  passCostForMonth,
  payrollText,
  phraseExoneration,
  readPassText,
  ruleFor,
  sentState,
  validatePassInput,
  type TransportPass,
} from "@/lib/team/transport";

/** Tour 160 : remboursement des transports, bornes et montants calculés à la main. */
const titre = (kind: string, coverStart: string, coverEnd: string, plus: Partial<TransportPass> = {}) => ({
  id: `${kind} ${coverStart}`,
  employeeId: "a",
  kind,
  amount: "90.80",
  coverStart,
  coverEnd,
  employerRatePct: "50",
  review: "valide" as const,
  ...plus,
});
const DECEMBRE = titre("navigo_mois", "2026-12-01", "2026-12-31");

describe("mois couverts et part du mois", () => {
  it("arrondi au mois le plus proche, au moins un", () => {
    expect(monthsCovered("2026-03-15", "2027-03-14")).toBe(12);
    expect(monthsCovered("2026-01-01", "2026-12-31")).toBe(12);
    expect(monthsCovered("2026-01-01", "2026-02-15")).toBe(2);
    expect(monthsCovered("2026-01-01", "2026-02-14")).toBe(1);
    expect(monthsCovered("2026-01-16", "2026-02-28")).toBe(1);
    expect(monthsCovered("2026-01-15", "2026-02-28")).toBe(2);
    expect(monthsCovered("2026-01-05", "2026-01-07")).toBe(1);
    expect([monthLast("2028-02"), addMonths("2026-12", 1), addMonths("2026-01", -1)]).toEqual([
      "2028-02-29",
      "2027-01",
      "2025-12",
    ]);
  });
  it("annuel : douze parts égales, du mois de début ; mensuel ou hebdomadaire : le mois du premier jour", () => {
    const annuel = titre("navigo_annuel", "2026-03-15", "2027-03-14", { amount: "1200" });
    const part = (p: TransportPass, m: string) => passCostForMonth(p, m).toFixed();
    expect(["2026-02", "2026-03", "2027-02", "2027-03"].map((m) => part(annuel, m))).toEqual([
      "0.00",
      "100.00",
      "100.00",
      "0.00",
    ]);
    const semaine = titre("navigo_semaine", "2026-11-30", "2026-12-06", { amount: "32.40" });
    expect([part(semaine, "2026-11"), part(semaine, "2026-12")]).toEqual(["32.40", "0.00"]);
    expect([part(DECEMBRE, "2026-12"), part(DECEMBRE, "2027-01"), part(DECEMBRE, "2026-11")]).toEqual([
      "90.80",
      "0.00",
      "0.00",
    ]);
    expect([
      monthTouched(semaine, "2026-11"),
      monthTouched(semaine, "2026-12"),
      monthTouched(semaine, "2027-01"),
    ]).toEqual([true, true, false]);
    expect([monthTouched(annuel, "2027-03"), monthTouched(annuel, "2027-04")]).toEqual([true, false]);
  });
});

describe("montant pris en charge", () => {
  it("temps partiel : entier dès la moitié de la durée, au prorata en dessous", () => {
    expect([partTimeFactor(null), partTimeFactor(0), partTimeFactor(1050)]).toEqual(["1", "1", "1"]);
    expect(partTimeFactor(1049)).toMatch(/^0\.99904/);
    expect(partTimeFactor(1)).toMatch(/^0\.00095/);
    // Convention à 32 h : la moitié est 16 h ; à 39 h, la durée légale reste le repère.
    expect([partTimeFactor(960, 1920), partTimeFactor(480, 1920), partTimeFactor(1050, 2340)]).toEqual([
      "1",
      "0.5",
      "1",
    ]);
  });
  it("80 % en 2026 : obligatoire, en plus, et part au-delà de 75 %", () => {
    const m = monthAmount([{ ...DECEMBRE, employerRatePct: "80" }], "2026-12", null);
    expect([m.employer, m.mandatory, m.extra, m.overExemption!].map((x) => x.toFixed())).toEqual([
      "72.64",
      "45.40",
      "27.24",
      "4.54",
    ]);
    const faible = monthAmount([{ ...DECEMBRE, employerRatePct: "40" }], "2026-12", 525);
    // Moins de 50 % : le minimum légal. Un quart de la durée légale : la moitié de la prise en charge.
    expect([faible.employer.toFixed(), faible.extra.toFixed(), faible.overExemption!.toFixed()]).toEqual([
      "22.70",
      "0.00",
      "0.00",
    ]);
    const janvier = titre("navigo_mois", "2027-01-01", "2027-01-31", { employerRatePct: "80" });
    expect(monthAmount([janvier], "2027-01", null).overExemption).toBeNull();
  });
  it("texte de la fin de mois", () => {
    const annuel = titre("navigo_annuel", "2026-03-15", "2027-03-14", { amount: "1200" });
    const velo = titre("velo_public", "2026-01-01", "2026-12-31", { amount: "48" });
    const texte = (passes: TransportPass[], minutes: number | null = null) =>
      payrollText(monthAmount(passes, "2026-12", minutes), passes);
    expect(texte([DECEMBRE])).toBe("Navigo mois 45,40 €");
    expect(texte([annuel, velo])).toBe(
      "Vélo en libre-service public (Vélib'…) (1/12 du titre) 2,00 € + Navigo annuel (1/12 du titre) 50,00 € = 52,00 €",
    );
    expect(texte([DECEMBRE], 525)).toBe(
      "Navigo mois 22,70 € · temps partiel < mi-temps : 50 % de la prise en charge (R3261-9)",
    );
    expect(texte([])).toBe("");
    expect(sentState("Navigo mois 45,40 €, panier", "Navigo mois 45,40 €")).toBe("transmis");
    expect(sentState("Navigo mois 40,00 €", "Navigo mois 45,40 €")).toBe("a_regulariser");
    expect([sentState("Navigo mois 40,00 €", ""), sentState("panier", "")]).toEqual(["a_regulariser", null]);
  });
  it("règle du jour, plafond annoncé seulement s'il est connu", () => {
    expect(["2025-12-31", "2026-01-01", "2026-12-31", "2027-01-01"].map((d) => ruleFor(d).exemptMaxRatePct)).toEqual([
      null,
      "75",
      "75",
      null,
    ]);
    expect(() => ruleFor("2008-12-31")).toThrow("Aucune règle");
    expect(phraseExoneration("2026-12")).toBe("Exonération jusqu'à 75 % en 2026.");
    expect(phraseExoneration("2027-01")).toContain("Plafond d'exonération de 2027 non connu");
  });
});

describe("titres en double", () => {
  const raisons = (x: TransportPass, y: TransportPass) => duplicates([x, y]).map((d) => d.reason);
  it("même semaine à partir de quatre jours communs", () => {
    const semaine = (de: string, a: string) => titre("navigo_semaine", de, a);
    expect(raisons(semaine("2026-12-07", "2026-12-13"), semaine("2026-12-10", "2026-12-16"))).toEqual(["meme_periode"]);
    expect(raisons(semaine("2026-12-07", "2026-12-13"), semaine("2026-12-11", "2026-12-17"))).toEqual([]);
    expect(raisons(semaine("2026-12-11", "2026-12-17"), semaine("2026-12-07", "2026-12-13"))).toEqual([]);
  });
  it("même famille, même durée, un jour commun suffit ; ni un autre salarié ni un titre refusé", () => {
    const annuel = titre("navigo_annuel", "2026-01-01", "2026-12-31");
    expect(raisons(annuel, titre("imagine_r", "2026-12-31", "2027-12-30"))).toEqual(["meme_periode"]);
    expect(raisons(annuel, titre("imagine_r", "2027-01-01", "2027-12-31"))).toEqual([]);
    expect(raisons(annuel, titre("velo_public", "2026-01-01", "2026-12-31"))).toEqual([]);
    expect(raisons(annuel, DECEMBRE)).toEqual([]);
    expect(raisons(DECEMBRE, { ...DECEMBRE, employeeId: "b" })).toEqual([]);
    expect(raisons(DECEMBRE, { ...DECEMBRE, review: "refuse" })).toEqual([]);
    const fichier = { fileHash: "x" };
    expect(raisons({ ...DECEMBRE, ...fichier }, { ...annuel, ...fichier })).toEqual(["meme_fichier"]);
    expect(raisons({ ...DECEMBRE, ...fichier }, titre("navigo_mois", "2027-01-01", "2027-01-31", fichier))).toEqual([
      "fichier_reutilise",
    ]);
  });
});

describe("saisie d'un titre", () => {
  const refus = (plus: object) =>
    validatePassInput({ ...DECEMBRE, ...plus } as Parameters<typeof validatePassInput>[0]).join(" ");
  it("prix, taux et durée, juste à la limite puis au-delà", () => {
    expect(refus({})).toBe("");
    expect(refus({ amount: "5000", employerRatePct: "100" })).toBe("");
    expect(refus({ amount: "5000.01" })).toContain("Prix trop élevé");
    for (const amount of ["0", "-1"]) expect(refus({ amount })).toBe("Le prix doit être supérieur à 0.");
    expect(refus({ amount: "abc" })).toBe("Prix illisible (ex. 14,50).");
    expect(refus({ employerRatePct: "49.99" })).toContain("inférieure à 50 %");
    expect(refus({ employerRatePct: "100.01" })).toContain("dépasser 100 %");
    expect(refus({ employerRatePct: "x" })).toBe("Taux invalide.");
    expect(refus({ kind: "avion" })).toContain("Type de titre inconnu.");
    expect(refus({ coverEnd: "2026-11-30" })).toBe("La fin de validité est avant le début.");
    expect(refus({ coverEnd: "2026-12-01" })).toBe("");
    expect(refus({ coverStart: "12/2026" })).toBe("Dates de validité invalides.");
    expect(refus({ coverEnd: "" })).toBe("Dates de validité invalides.");
    const duree = (kind: string, coverEnd: string) => refus({ kind, coverStart: "2026-01-01", coverEnd });
    expect([duree("navigo_semaine", "2026-01-08"), duree("navigo_mois", "2026-02-01")]).toEqual(["", ""]);
    expect(duree("navigo_annuel", "2027-01-05")).toBe("");
    expect(duree("navigo_semaine", "2026-01-09")).toContain("7 jours au plus");
    expect(duree("navigo_mois", "2026-02-02")).toContain("un mois au plus");
    expect(duree("navigo_annuel", "2027-01-06")).toContain("un an au plus");
  });
  it("lecture d'une attestation", () => {
    const annuel = "Forfait Navigo annuel Titulaire : Zoé Martin né le Montant 1 098,40 € du 01/03/2026 au 28/02/2027";
    expect(readPassText(annuel)).toEqual({
      kind: "navigo_annuel",
      amount: "1098.40",
      coverStart: "2026-03-01",
      coverEnd: "2027-02-28",
      holder: "Zoé Martin",
    });
    expect(readPassText("90,80 € puis 90,80 €").amount).toBe("90.80");
    expect(readPassText("90,80 € puis 45,40 €").amount).toBeUndefined();
    expect(readPassText("Valable 01/12/2026 31/12/2026")).toEqual({ coverStart: "2026-12-01", coverEnd: "2026-12-31" });
    expect(readPassText("Valable 31/12/2026 01/12/2026")).toEqual({});
    expect(readPassText("Valable 01/12/2026 01/12/2026")).toEqual({});
    expect(readPassText("01/12/2026 15/12/2026 31/12/2026")).toEqual({});
    const genre = (t: string) => readPassText(t).kind;
    expect(["Navigo semaine", "Liberté +", "Imagine R", "Navigo mois", "Vélib", "bus"].map(genre)).toEqual([
      "navigo_semaine",
      "navigo_liberte",
      "imagine_r",
      "navigo_mois",
      "velo_public",
      undefined,
    ]);
    expect([
      holderMatches("MARTIN Zoe", "Zoé", "Martin"),
      holderMatches("Zoé Durand", "Zoé", "Martin"),
      holderMatches("", "Zoé", "Martin"),
    ]).toEqual([true, false, null]);
  });
  it("ce que le salarié a changé reste, le reste vient du document", () => {
    const lu = { kind: "navigo_annuel" as const, amount: "1098.40", coverStart: "2026-03-01", coverEnd: "2027-02-28" };
    const propose = { kind: "navigo_mois", amount: "", coverStart: "2026-12-01", coverEnd: "2026-12-31" };
    expect(mergeReadPass(propose, lu, "2026-12")).toEqual({ ...lu, amount: "1098,40" });
    const change = { kind: "imagine_r", amount: "350", coverStart: "2026-09-01", coverEnd: "2027-08-31" };
    expect(mergeReadPass(change, lu, "2026-12")).toEqual(change);
    expect(mergeReadPass({ ...propose, coverEnd: "2026-12-30" }, lu, "2026-12").coverStart).toBe("2026-12-01");
    expect(mergeReadPass({ kind: "", amount: "", coverStart: "", coverEnd: "" }, {}, "")).toEqual({
      kind: "",
      amount: "",
      coverStart: "",
      coverEnd: "",
    });
    expect(mergeReadPass(propose, { amount: "90.80" }, "2026-12")).toEqual({ ...propose, amount: "90,80" });
  });
});

describe("dossier du mois", () => {
  const etat = (passes: TransportPass[], month = "2026-12", today = "2026-12-10", plus: object = {}) =>
    employeeMonthState({ passes, month, today, active: true, ...plus });
  const annuel = (de: string, a: string, plus: Partial<TransportPass> = {}) => titre("navigo_annuel", de, a, plus);

  it("annuel : prévenu 30 jours avant la fin, sauf si le suivant commence dans les 7 jours", () => {
    expect(etat([annuel("2026-01-10", "2027-01-09")])).toEqual({
      status: "expire_bientot",
      issues: ["Navigo annuel valable jusqu'au 09/01/2027"],
      needsUpload: true,
      coveredUntil: "2027-01-09",
    });
    expect(etat([annuel("2026-01-11", "2027-01-10")]).status).toBe("valide");
    const fin = annuel("2026-01-01", "2026-12-31");
    expect(etat([fin, annuel("2027-01-07", "2028-01-06", { review: "a_verifier" })]).status).toBe("valide");
    expect(etat([fin, annuel("2027-01-08", "2028-01-07")]).status).toBe("expire_bientot");
    expect(etat([fin], "2026-12", "2026-12-31").status).toBe("expire_bientot");
    expect(etat([annuel("2025-12-11", "2026-12-10")]).status).toBe("expire_bientot");
    expect(etat([DECEMBRE]).status).toBe("valide");
  });
  it("rien ce mois-ci : annuel expiré, mensuel manquant, rien à demander avant le mois", () => {
    expect(etat([annuel("2025-12-01", "2026-11-30")])).toMatchObject({
      status: "expire",
      issues: ["Navigo annuel terminé le 30/11/2026"],
      needsUpload: true,
    });
    const janvier = etat([titre("navigo_mois", "2026-11-01", "2026-11-30"), DECEMBRE], "2027-01", "2026-12-31");
    expect(janvier).toMatchObject({
      status: "manquant",
      issues: ["Aucun justificatif pour janvier 2027"],
      needsUpload: false,
      coveredUntil: "2026-12-31",
    });
    expect(etat([DECEMBRE], "2027-01", "2027-01-01").needsUpload).toBe(true);
    // Le dernier titre terminé décide, quel que soit l'ordre.
    const vieux = annuel("2025-01-01", "2025-12-31");
    for (const x of [
      [vieux, DECEMBRE],
      [DECEMBRE, vieux],
    ])
      expect(etat(x, "2027-01", "2027-01-05").status).toBe("manquant");
    expect(etat([titre("navigo_mois", "2027-01-01", "2027-01-31")])).toMatchObject({
      status: "non_concerne",
      coveredUntil: null,
    });
  });
  it("refusé, à vérifier, sans abonnement, parti", () => {
    const refuse = { ...DECEMBRE, review: "refuse" as const };
    expect(etat([refuse])).toMatchObject({ status: "manquant", needsUpload: true });
    expect(etat([refuse], "2026-12", "2026-11-30").needsUpload).toBe(false);
    expect(etat([refuse], "2027-01", "2027-01-05").status).toBe("non_concerne");
    expect(etat([{ ...DECEMBRE, review: "a_verifier" }])).toMatchObject({
      status: "a_verifier",
      issues: ["Justificatif à vérifier"],
    });
    const novembre = titre("navigo_mois", "2026-11-01", "2026-11-30");
    const sans = (optedOutFrom: string, passes = [novembre]) => etat(passes, "2026-12", "2026-12-10", { optedOutFrom });
    expect(sans("2026-12-31").status).toBe("non_concerne");
    expect(sans("2027-01-01").status).toBe("manquant");
    expect(sans("2026-12-01", [DECEMBRE]).status).toBe("valide");
    expect(etat([DECEMBRE], "2026-12", "2026-12-10", { active: false }).status).toBe("non_concerne");
  });
  it("doublons dits seulement le mois concerné", () => {
    const f = { fileHash: "x" };
    const janvier = titre("navigo_mois", "2027-01-01", "2027-01-31", f);
    expect(etat([{ ...DECEMBRE, ...f }, janvier]).issues).toEqual([
      "Même fichier que le titre du 01/01/2027 : à contrôler",
    ]);
    expect(etat([{ ...DECEMBRE, ...f }, janvier], "2027-01").issues).toEqual([
      "Même fichier que le titre du 01/12/2026 : à contrôler",
    ]);
    const deux = [DECEMBRE, { ...DECEMBRE, id: "2" }];
    expect(etat(deux).issues).toEqual(["Deux titres couvrent la même période"]);
    expect(etat(deux.map((p) => ({ ...p, ...f }))).issues).toEqual(["Même justificatif déposé deux fois"]);
    expect(etat(deux, "2027-01", "2027-01-05").issues).toEqual(["Aucun justificatif pour janvier 2027"]);
  });
});
