import { describe, expect, it } from "vitest";
import {
  analyseCooling,
  cellulesAuChoix,
  coolingMethodLabel,
  formatMinutes,
  sortCurve,
  tropRapide,
  validateCoolingSettings,
  type CurvePoint,
} from "@/lib/haccp/cooling";
import { STEPS } from "@/lib/haccp/ccp";
import { calmBanner, dueLabel, openSlots, readingSlots, taskState, toMinutes } from "@/lib/haccp/now";
import {
  matchRecall,
  memeProduit,
  normalizeGtin,
  parseRecall,
  recalledLotsNotCited,
  type RecallProduct,
} from "@/lib/haccp/recalls";
import {
  checklistDue,
  cleaningDue,
  cleaningForgotten,
  dlcExpired,
  eveningPassDue,
  formatRange,
  formatTemperature,
  freshness,
  isConform,
  oilConform,
  parsePercent,
  parseTemperature,
  productTempCheck,
} from "@/lib/haccp/rules";

/** Tour 154 de l'audit 360° (chantier 12) : la valeur juste à la limite de chaque règle d'hygiène, et celle juste après. */
describe("températures et huile", () => {
  const conforme = (...a: Parameters<typeof productTempCheck>) => productTempCheck(...a).conform;
  it("à cœur : 63 °C au moins, 3 °C au plus", () => {
    expect([conforme("coeur_chaud", "63", null, null), conforme("coeur_chaud", "62.9", null, null)]).toEqual([
      true,
      false,
    ]);
    expect([conforme("coeur_froid", "3", null, null), conforme("coeur_froid", "3.1", null, null)]).toEqual([
      true,
      false,
    ]);
  });
  it("refroidissement : moins de 10 °C, en deux heures au plus", () => {
    expect(conforme("refroidissement", "70", "9.9", 120)).toBe(true);
    expect(productTempCheck("refroidissement", "70", "10", 121).problems).toEqual([
      "pas descendu sous 10 °C",
      "plus de 2 h de refroidissement",
    ]);
    expect(conforme("refroidissement", "70", null, null)).toBe(true);
  });
  it("remise en température : 63 °C au moins, en une heure au plus", () => {
    expect(conforme("remise_en_temperature", "4", "63", 60)).toBe(true);
    expect(productTempCheck("remise_en_temperature", "4", "62.9", 61).problems).toEqual([
      "moins de 63 °C atteints",
      "plus d'1 h de remise en température",
    ]);
    expect(conforme("remise_en_temperature", "4", null, null)).toBe(true);
  });
  it("huile : 180 °C et 25 % acceptés, au-dessus signalé, une mesure absente ne dit rien", () => {
    expect(oilConform("180", "25")).toEqual({ conform: true, problems: [] });
    expect(oilConform("180.1", null)).toMatchObject({ conform: false, problems: [expect.stringContaining("180")] });
    expect(oilConform(null, "25.1")).toMatchObject({ conform: false, problems: [expect.stringContaining("25")] });
  });
  it("plage d'une enceinte : les deux bornes sont conformes", () => {
    expect(["-0.1", "0", "4", "4.1"].map((t) => isConform(t, "0", "4"))).toEqual([false, true, true, false]);
    expect([formatRange("0", "4"), formatRange(null, "-18"), formatRange("63", null)]).toEqual([
      "0 à 4 °C",
      "≤ −18 °C",
      "≥ 63 °C",
    ]);
  });
  it("plan de maîtrise : les limites écrites sont celles des règles", () => {
    expect(STEPS.cuisson!.limit).toBe("Cœur : 63 °C au moins");
    expect(STEPS.refroidissement!.limit).toBe("De 63 °C à moins de 10 °C en moins de 2 h");
    expect(STEPS.reception!.limit).toMatch(/^Frais \d.* °C max, surgelés −\d+ °C max$/);
    expect(formatTemperature("18.55")).toBe("18,6 °C");
  });
  it("saisie au dixième, texte refusé", () => {
    expect([parseTemperature("3,25"), parsePercent("12,34 %")]).toEqual(["3.3", "12.3"]);
    expect(() => parsePercent("beaucoup")).toThrow("Pourcentage illisible");
  });
});

describe("nettoyage et échéances", () => {
  it("DLC : bonne jusqu'au jour même", () => {
    expect([dlcExpired("2026-11-02", "2026-11-02"), dlcExpired("2026-11-01", "2026-11-02")]).toEqual([false, true]);
  });
  it("chaque fréquence redemande un passage au bout de sa période, pas avant", () => {
    const du = (frequence: string, jours: [string, string]) =>
      jours.map((dernier) => cleaningDue(frequence, dernier, "2026-11-30"));
    expect(du("semaine", ["2026-11-24", "2026-11-23"])).toEqual([false, true]);
    expect(du("mois", ["2026-11-01", "2026-10-31"])).toEqual([false, true]);
  });
  it("poste oublié : après 10 ou 37 jours, sans compter les fermetures", () => {
    const oublie = (frequence: string, depuis: string, fermes = 0) =>
      cleaningForgotten(frequence, depuis, "2020-01-01", "2026-11-30", () => fermes);
    expect([oublie("semaine", "2026-11-20"), oublie("semaine", "2026-11-19")]).toEqual([false, true]);
    expect([oublie("mois", "2026-10-24"), oublie("mois", "2026-10-23")]).toEqual([false, true]);
    expect(oublie("semaine", "2026-11-19", 1)).toBe(false);
  });
  it("un passage à 17 h pile compte pour le soir", () => {
    const soir = (dernier: string) => eveningPassDue("service", `2026-11-30 ${dernier}`, "2026-11-30", "18:00", true);
    expect([soir("16:59"), soir("17:00")]).toEqual([true, false]);
  });
  it("liste faite après l'heure limite : faite, pas en retard", () => {
    expect(checklistDue("11:00", true, "15:00")).toBe("faite");
    expect([checklistDue("11:00", false, "10:59"), checklistDue("11:00", false, "11:00")]).toEqual([
      "a_faire",
      "en_retard",
    ]);
    expect(freshness(null)).toBe("missing");
  });
});

describe("courbe de refroidissement", () => {
  const T0 = Date.parse("2026-11-02T14:00:00Z");
  const point = (minutes: number, temp: string, kind: CurvePoint["kind"]): CurvePoint => ({
    at: new Date(T0 + minutes * 60_000),
    temp,
    kind,
  });
  it("le départ reste premier et la fin dernière, même à la même minute", () => {
    const melange = [point(0, "9", "fin"), point(0, "40", "point"), point(0, "70", "debut")];
    expect(sortCurve(melange).map((p) => p.kind)).toEqual(["debut", "point", "fin"]);
  });
  it("sans aucune mesure : erreur nette, pas une courbe conforme", () => {
    expect(() => analyseCooling([], { finished: true })).toThrow("Courbe vide");
  });
  it("départ à 63 °C pile : aucune remarque ; à 62,9 °C : signalé", () => {
    const remarques = (depart: string) =>
      analyseCooling([point(0, depart, "debut"), point(60, "9", "fin")], { finished: true }).remarks.length;
    expect([remarques("63"), remarques("62.9")]).toEqual([0, 1]);
  });
  it("moins de deux minutes : saisie à vérifier ; deux minutes : non", () => {
    expect([tropRapide("63", 1), tropRapide("63", 2)]).toEqual([true, false]);
  });
  it("suivi en cours, sous 10 °C trop tard : déjà non conforme", () => {
    const encours = (minutes: number) =>
      analyseCooling([point(0, "70", "debut"), point(minutes, "9", "point")], {
        finished: false,
        now: new Date(T0 + 200 * 60_000),
      }).conform;
    expect([encours(120), encours(121)]).toEqual([true, false]);
  });
  it("mesures espacées : cinq minutes de tolérance", () => {
    const espace = (minutes: number) =>
      analyseCooling([point(0, "70", "debut"), point(minutes, "9", "fin")], {
        finished: true,
        checkEveryMinutes: 30,
      }).remarks.length;
    expect([espace(35), espace(36)]).toEqual([0, 1]);
  });
  it("réglages d'une méthode : bornes acceptées, une minute de trop refusée", () => {
    const refus = (cible: string, delai: number, rappel: number | null) =>
      validateCoolingSettings(cible, delai, rappel) !== null;
    expect([refus("-5", 10, 5), refus("10", 120, 120)]).toEqual([false, false]);
    expect([refus("-5.1", 60, null), refus("10", 9, null), refus("10", 121, null), refus("10", 10.5, null)]).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect([refus("10", 60, 4), refus("10", 60, 121)]).toEqual([true, true]);
  });
  it("cellules proposées : en service, plus celle déjà choisie", () => {
    const e = (id: string, kind: string, retiree = false) => ({
      id,
      name: id,
      kind,
      archivedAt: retiree ? new Date(T0) : null,
    });
    const parc = [e("a", "cellule"), e("b", "cellule", true), e("c", "frigo"), e("d", "cellule", true)];
    expect(cellulesAuChoix(parc).map((x) => x.name)).toEqual(["a"]);
    expect(cellulesAuChoix(parc, "b").map((x) => x.name)).toEqual(["a", "b (retirée)"]);
  });
  it("libellés", () => {
    expect([59, 60, 65].map(formatMinutes)).toEqual(["59 min", "1 h", "1 h 05"]);
    expect([coolingMethodLabel("cellule"), coolingMethodLabel("?")]).toEqual([
      "Cellule de refroidissement",
      "Méthode non précisée",
    ]);
  });
});

describe("tournées du jour", () => {
  it("la nuit d'avant 4 h appartient à la veille", () => {
    expect([toMinutes("04:00"), toMinutes("03:59"), toMinutes("00:30")]).toEqual([240, 1679, 1470]);
  });
  it("« maintenant » une heure avant l'heure limite", () => {
    expect(["10:59", "11:00", "12:00"].map((t) => taskState("12:00", t))).toEqual([
      "plus_tard",
      "maintenant",
      "en_retard",
    ]);
  });
  it("heures retenues : par défaut, ou réparties dans celles du restaurant", () => {
    const heures = ["08:00", "11:00", "15:00", "20:00"];
    expect(readingSlots([], 1)).toEqual(["11:00"]);
    expect([readingSlots(heures, 2), readingSlots(heures, 3)]).toEqual([
      ["08:00", "20:00"],
      ["08:00", "15:00", "20:00"],
    ]);
  });
  it("un relevé une heure avant la tournée du soir la couvre ; une minute plus tôt, il couvre celle du midi", () => {
    const tournees = ["11:00", "19:00"];
    expect([openSlots(tournees, 1, ["18:00"]), openSlots(tournees, 1, ["17:59"])]).toEqual([["11:00"], ["19:00"]]);
  });
  it("retard en minutes jusqu'à une heure, et accord du nombre de tâches", () => {
    const retard = (t: string) => dueLabel({ dueBy: "11:00", state: "en_retard" }, t);
    expect([retard("11:59"), retard("12:00")].map((s) => s.split(" · ")[1])).toEqual(["retard 59 min", "en retard"]);
    const tache = { dueBy: null, state: "plus_tard" as const };
    expect([calmBanner([tache]).hint, calmBanner([tache, tache]).hint]).toEqual([
      "1 tâche à faire",
      "2 tâches à faire",
    ]);
  });
});

describe("rappels de produits", () => {
  const fiche = { gtins: [] as string[], lots: [] as string[], brand: null, label: "", references: null };
  const produit = (over: Partial<RecallProduct>): RecallProduct => ({ kind: "etiquette", id: "1", name: "x", ...over });
  const rillettes = { ...fiche, brand: "Ferme Dupont", label: "Rillettes de porc", lots: ["L77012"] };
  it("un autre code-barres qui ne diffère que par son premier chiffre n'est pas le même produit", () => {
    const unite = normalizeGtin("3123456789012")!;
    expect(memeProduit(unite)).not.toBe(memeProduit(normalizeGtin("4123456789012")!));
    expect(memeProduit(unite)).toBe(memeProduit(normalizeGtin("13123456789019")!));
  });
  it("même marque et même mot : à vérifier sur une étiquette, rien sur une réception", () => {
    const p = { name: "Rillettes du pays", brand: "Dupont" };
    expect(matchRecall(rillettes, [produit(p)])?.strength).toBe("a_verifier");
    expect(matchRecall(rillettes, [produit({ ...p, kind: "reception" })])).toBeNull();
    expect(matchRecall(rillettes, [produit({ name: "Terrine au porc", brand: "Dupont" })])?.strength).toBe(
      "a_verifier",
    );
  });
  it("le rapprochement le plus sûr passe devant, un produit n'est cité qu'une fois", () => {
    const doute = produit({ name: "Rillettes", brand: "Dupont" });
    const sur = produit({ id: "2", name: "Bocal", lot: "L77012" });
    const r = matchRecall(rillettes, [doute, sur, sur])!;
    expect(r.strength).toBe("probable");
    expect(r.products.map((p) => p.id)).toEqual(["2", "1"]);
  });
  it("un lot plus long déjà cité ne cache pas le lot rappelé", () => {
    const p = produit({ lot: "L7701" });
    const oublies = (detail: string) => recalledLotsNotCited({ lots: ["L7701"] }, [p], [detail]).length;
    expect([oublies("lot L77012 identique"), oublies("lot L7701 identique"), oublies("aucun lot")]).toEqual([1, 0, 1]);
    const deux = produit({ lot: "L8801 L7701" });
    expect(recalledLotsNotCited({ lots: ["L7701"] }, [deux], []).length).toBe(1);
  });
  it("fiche officielle : identification écrite en texte simple, date de fin au bon format", () => {
    const r = parseRecall({
      id: 1,
      categorie_produit: "alimentation",
      date_publication: "2026-11-02T10:00:00+00:00",
      libelle: "Rillettes",
      identification_produits: "3123456789012$L77012$DLC$2026-11-30",
      date_de_fin_de_la_procedure_de_rappel: "2026-12-31T00:00:00+00:00",
    });
    expect(r).toMatchObject({ gtins: ["03123456789012"], lots: ["L77012"], endsOn: "2026-12-31" });
  });
});
