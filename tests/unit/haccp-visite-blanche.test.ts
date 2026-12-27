import { describe, expect, it } from "vitest";
import { levelOf, visiteBlanche, type VisiteInput } from "@/lib/haccp/visite-blanche";
import { VISITE_CHECK_TO_HREF } from "@/lib/haccp/hub";
import { HACCP_REGISTER_GROUPS } from "@/lib/haccp/sections";
import { cleaningForgotten } from "@/lib/haccp/rules";
import { completionOf, openLabNonConform } from "@/lib/services/haccp/haccp-visite-blanche";
import type { DailyGrid } from "@/lib/services/haccp/haccp-daily";

/** Un établissement exemplaire : tout est tenu, rien en retard. */
const LABO = { contract: true, contractExpired: false, late: false, nonConform12m: 0, visits12m: 2, overdueResults: 0 };
const perfect = (): VisiteInput => ({
  equipment: 4,
  temperatures: { done: 240, expected: 240, expectedDays: 30, missedDays: 0 },
  receptionsExpected: { done: 12, expected: 12, expectedDays: 30, missedDays: 0 },
  receptionsTotal: 40,
  receptionLastDays: 1,
  cleaningTasks: 10,
  cleaning: { done: 300, expected: 300, expectedDays: 30, missedDays: 0 },
  checklistTemplates: 2,
  checklists: { done: 60, expected: 60, expectedDays: 30, missedDays: 0 },
  fryers: 1,
  oilLastDays: 2,
  traceLastDays: 0,
  openedExpired: 0,
  coolingLate: 0,
  coolingToEnd: 0,
  productTempsLate: 0,
  correctiveOpen: 0,
  correctiveOldestDays: null,
  pest: { contract: true, contractExpired: false, late: false, visited: true, scheduled: true, lastActivity: "aucune" },
  lab: LABO,
  pms: { validated: true, upToDate: true, reviewOverdue: false },
  training: { staff: 5, trained: 1, proven: 1 },
  thermometers: { total: 2, unreliable: 0, due: 0 },
  allergens: { dishes: 12, incomplete: 0 },
  cleaningPeriodic: { total: 2, neverDone: 0, forgotten: [] },
});

describe("visite blanche HACCP (v0.384)", () => {
  it("un établissement qui tient tout est « Très satisfaisant », sans écart", () => {
    const r = visiteBlanche(perfect(), "?e=x");
    expect(r.level).toBe("tres_satisfaisant");
    expect(r.gaps).toEqual([]);
    expect(r.ok.length).toBe(r.checked);
    expect(r.checked).toBeGreaterThanOrEqual(10);
  });

  it("le niveau suit l'écart le plus grave, les conseils ne comptent pas", () => {
    expect(levelOf([])).toBe("tres_satisfaisant");
    expect(levelOf([{ severity: "conseil" }])).toBe("tres_satisfaisant");
    expect(levelOf([{ severity: "mineur" }, { severity: "conseil" }])).toBe("satisfaisant");
    expect(levelOf([{ severity: "mineur" }, { severity: "majeur" }])).toBe("a_ameliorer");
    expect(levelOf([{ severity: "majeur" }, { severity: "urgent" }])).toBe("a_corriger_urgence");
  });

  it("un produit à DLC dépassée en cuisine est urgent et renvoie vers la traçabilité de l'établissement", () => {
    const r = visiteBlanche({ ...perfect(), openedExpired: 2 }, "?e=abc");
    expect(r.level).toBe("a_corriger_urgence");
    const g = r.gaps[0]!;
    expect(g.id).toBe("tracabilite-dlc");
    expect(g.severity).toBe("urgent");
    expect(g.href).toBe("/haccp/tracabilite?e=abc");
    expect(g.title).toMatch(/^2 produits entamés/);
  });

  it("sans frigo suivi : urgent, bouton vers les équipements", () => {
    const r = visiteBlanche({ ...perfect(), equipment: 0 });
    expect(r.gaps.find((g) => g.id === "froid-equipements")).toMatchObject({
      severity: "urgent",
      href: "/haccp/equipements",
    });
  });

  it("relevés : moins de 80 % = important, de 80 à 95 % = à reprendre, 95 % et plus = en ordre", () => {
    const at = (done: number) =>
      visiteBlanche({ ...perfect(), temperatures: { done, expected: 100, expectedDays: 30, missedDays: 3 } }).gaps.find(
        (g) => g.id === "froid-releves",
      );
    expect(at(79)?.severity).toBe("majeur");
    expect(at(80)?.severity).toBe("mineur");
    expect(at(94)?.title).toMatch(/94 % fait, 3 jours sur 30 avec un oubli$/);
    expect(at(95)).toBeUndefined();
  });

  it("un relevé de trop ne compense pas un oubli (plafond à 100 %)", () => {
    expect(
      visiteBlanche({ ...perfect(), temperatures: { done: 500, expected: 100, expectedDays: 30, missedDays: 0 } })
        .level,
    ).toBe("tres_satisfaisant");
  });

  it("pas de plan de nettoyage ni de lutte contre les nuisibles : « À améliorer »", () => {
    const r = visiteBlanche({
      ...perfect(),
      cleaningTasks: 0,
      pest: {
        contract: false,
        contractExpired: false,
        late: false,
        visited: false,
        scheduled: false,
        lastActivity: null,
      },
    });
    expect(r.level).toBe("a_ameliorer");
    expect(r.gaps.map((g) => g.id)).toEqual(expect.arrayContaining(["nettoyage-plan", "nuisibles-contrat"]));
  });

  it("forte activité de nuisibles au dernier passage : urgent", () => {
    const r = visiteBlanche({
      ...perfect(),
      pest: {
        contract: true,
        contractExpired: false,
        late: false,
        visited: true,
        scheduled: true,
        lastActivity: "forte",
      },
    });
    expect(r.level).toBe("a_corriger_urgence");
  });

  it("C01-159 : sans passage, sans constat ou sans fréquence, rien n'est annoncé en règle", () => {
    const of = (p: object) => visiteBlanche({ ...perfect(), pest: { ...perfect().pest, ...p } });
    const pest = (r: ReturnType<typeof visiteBlanche>, k: "ok" | "gaps") =>
      r[k].filter((x) => x.domain === "nuisibles").map((x) => x.title);
    expect(pest(of({}), "gaps")).toEqual([]);
    expect(pest(of({ visited: false, lastActivity: null }), "gaps")[0]).toMatch(/Aucun passage/);
    expect(pest(of({ lastActivity: null }), "gaps")[0]).toMatch(/non renseigné/);
    expect(pest(of({ lastActivity: null }), "ok").join()).not.toMatch(/Aucune activité/);
    expect(pest(of({ scheduled: false }), "gaps")[0]).toMatch(/Fréquence/);
    expect(pest(of({ scheduled: false }), "ok").join()).not.toMatch(/à jour/);
  });

  it("actions correctives : récentes = à reprendre, plus de 2 jours = important", () => {
    expect(visiteBlanche({ ...perfect(), correctiveOpen: 1, correctiveOldestDays: 0 }).level).toBe("satisfaisant");
    expect(visiteBlanche({ ...perfect(), correctiveOpen: 3, correctiveOldestDays: 5 }).level).toBe("a_ameliorer");
  });

  it("C01-113 : jamais « 100 % » sans jour à juger, ni avec un seul oubli", () => {
    const none = { done: 0, expected: 0, expectedDays: 30, missedDays: 0 };
    const r = visiteBlanche({ ...perfect(), temperatures: none, cleaning: none, checklists: none });
    const titles = r.ok.filter((o) => ["froid-releves", "nettoyage-fait", "autocontroles-listes"].includes(o.id));
    expect(titles).toHaveLength(3);
    for (const t of titles) expect(t.title).toMatch(/pas encore de jour complet à juger/);
    const one = visiteBlanche({
      ...perfect(),
      temperatures: { done: 239, expected: 240, expectedDays: 30, missedDays: 1 },
    });
    expect(one.ok.find((o) => o.id === "froid-releves")!.title).toContain("99 %");
  });

  it("C01-115 : une analyse conforme après une non conforme referme le point, même sans contrat", () => {
    const v = (visitOn: string, result: string, cancelledAt: Date | null = null) => ({ visitOn, result, cancelledAt });
    const list = [v("2026-12-01", "en_attente"), v("2026-11-01", "conforme"), v("2026-10-01", "non_conforme")];
    expect(openLabNonConform(list, "2025-12-24")).toBe(0);
    expect(openLabNonConform([v("2026-12-10", "non_conforme"), ...list], "2025-12-24")).toBe(1);
    expect(openLabNonConform([v("2026-12-10", "conforme", new Date()), list[2]!], "2025-12-24")).toBe(1);
    const r = visiteBlanche({ ...perfect(), lab: { ...LABO, contract: false, nonConform12m: 1 } });
    expect(r.gaps[0]).toMatchObject({ id: "autocontroles-labo", severity: "majeur" });
  });

  it("C01-350 et C01-351 : thermomètre faux et allergènes manquants comptent dans la visite", () => {
    const of = (x: Partial<VisiteInput>) => visiteBlanche({ ...perfect(), ...x }, "?e=x");
    const faux = of({ thermometers: { total: 2, unreliable: 1, due: 1 } });
    expect(faux.level).toBe("a_ameliorer");
    expect(faux.gaps[0]).toMatchObject({
      id: "froid-thermometres",
      title: "1 thermomètre non fiable encore en service",
      href: "/haccp/thermometres?e=x",
    });
    expect(of({ thermometers: { total: 2, unreliable: 0, due: 2 } }).gaps[0]!.title).toBe("2 thermomètres à vérifier");
    // Aucun thermomètre noté : un conseil, le niveau ne bouge pas.
    expect(of({ thermometers: { total: 0, unreliable: 0, due: 0 } }).level).toBe("tres_satisfaisant");
    expect(of({ allergens: { dishes: 12, incomplete: 3 } }).gaps[0]!.title).toBe("Allergènes à compléter pour 3 plats");
    const sans = of({ allergens: { dishes: 0, incomplete: 0 } });
    expect([...sans.gaps, ...sans.ok].some((x) => x.id === "documents-allergenes")).toBe(false);
  });

  it("C01-354 : chaque point de la visite donne sa pastille à la page qu'il concerne dans « Tout le HACCP »", () => {
    const pages = new Set<string>(HACCP_REGISTER_GROUPS.flatMap((g) => g.items.map((i) => i.href)));
    const vide = visiteBlanche({
      ...perfect(),
      equipment: 0,
      thermometers: { total: 1, unreliable: 1, due: 0 },
      allergens: { dishes: 3, incomplete: 1 },
      coolingLate: 1,
      coolingToEnd: 1,
      productTempsLate: 1,
      fryers: 1,
      oilLastDays: null,
      openedExpired: 1,
      traceLastDays: null,
      checklistTemplates: 1,
      checklists: { done: 0, expected: 30, expectedDays: 30, missedDays: 30 },
      lab: { ...LABO, overdueResults: 1 },
      pms: { validated: false, upToDate: false, reviewOverdue: false },
      training: { staff: 2, trained: 0, proven: 0 },
    });
    const oublies = vide.gaps.filter((g) => pages.has(g.href) && VISITE_CHECK_TO_HREF[g.id] !== g.href);
    expect(oublies.map((g) => g.id)).toEqual([]);
    expect(vide.gaps.filter((g) => pages.has(g.href)).length).toBeGreaterThan(10);
  });

  it("C01-353 : un poste de la semaine ou du mois oublié se voit", () => {
    expect(cleaningForgotten("mois", "2026-11-20", "2026-01-01", "2026-12-27")).toBe(false);
    expect(cleaningForgotten("mois", "2026-11-19", "2026-01-01", "2026-12-27")).toBe(true);
    expect(cleaningForgotten("semaine", null, "2026-12-17", "2026-12-27")).toBe(false);
    expect(cleaningForgotten("semaine", null, "2026-12-16", "2026-12-27")).toBe(true);
    expect(cleaningForgotten("jour", "2026-01-01", "2026-01-01", "2026-12-27")).toBe(false);
    const of = (cleaningPeriodic: VisiteInput["cleaningPeriodic"]) => visiteBlanche({ ...perfect(), cleaningPeriodic });
    const r = of({ total: 2, neverDone: 1, forgotten: ["Hotte"] });
    expect(r.gaps[0]).toMatchObject({
      id: "nettoyage-periodique",
      title: "Nettoyage de la semaine ou du mois oublié : Hotte",
    });
    // Créés cette semaine, pas encore faits : ni oubli, ni « à jour ».
    const neuf = of({ total: 2, neverDone: 2, forgotten: [] });
    expect([...neuf.gaps, ...neuf.ok].some((x) => x.id === "nettoyage-periodique")).toBe(false);
  });

  it("C01-349 : le laboratoire n'est « à jour » qu'avec des analyses rendues", () => {
    const of = (x: Partial<typeof LABO>) => {
      const r = visiteBlanche({ ...perfect(), lab: { ...LABO, ...x } });
      return [...r.gaps, ...r.ok].find((g) => g.id === "autocontroles-labo")!;
    };
    expect(of({}).title).toBe("Analyses de laboratoire à jour");
    expect(of({ overdueResults: 1 })).toMatchObject({
      severity: "mineur",
      title: "Un résultat d'analyse toujours attendu",
    });
    expect(of({ overdueResults: 3 }).title).toBe("3 résultats d'analyse toujours attendus");
    // Des analyses faites sans contrat enregistré : « Pas d'analyses enregistrées » était faux.
    expect(of({ contract: false, visits12m: 2 }).title).toBe("Analyses de laboratoire à jour");
    expect(of({ contractExpired: true })).toMatchObject({
      severity: "conseil",
      title: expect.stringMatching(/terminé/),
    });
    expect(of({ visits12m: 0 })).toMatchObject({
      severity: "conseil",
      title: expect.stringMatching(/^Aucune analyse/),
    });
  });

  it("C01-333 : plan jamais validé ou personne de formé, le niveau n'est plus « Très satisfaisant »", () => {
    const of = (x: Partial<VisiteInput>) => visiteBlanche({ ...perfect(), ...x }, "?e=x").gaps[0];
    expect(of({ pms: { validated: false, upToDate: false, reviewOverdue: true } })).toMatchObject({
      id: "documents-pms",
      severity: "majeur",
      href: "/haccp/pms?e=x",
    });
    expect(of({ pms: { validated: true, upToDate: false, reviewOverdue: false } })?.title).toMatch(/a changé/);
    expect(of({ pms: { validated: true, upToDate: true, reviewOverdue: true } })?.title).toMatch(/Revue annuelle/);
    expect(of({ training: { staff: 3, trained: 0, proven: 0 } })).toMatchObject({
      id: "documents-formation",
      severity: "majeur",
    });
    expect(of({ training: { staff: 3, trained: 2, proven: 0 } })?.severity).toBe("mineur");
    expect(of({ training: { staff: 0, trained: 0, proven: 0 } })?.title).toMatch(/donnée manquante/);
  });

  it("huiles : jugées seulement s'il y a une friteuse", () => {
    expect(visiteBlanche({ ...perfect(), fryers: 0, oilLastDays: null }).gaps).toEqual([]);
    expect(visiteBlanche({ ...perfect(), oilLastDays: null }).gaps[0]).toMatchObject({
      id: "cuisson-huiles",
      severity: "majeur",
    });
    expect(visiteBlanche({ ...perfect(), oilLastDays: 10 }).gaps[0]).toMatchObject({
      id: "cuisson-huiles",
      severity: "mineur",
    });
  });

  it("sans livraison commandée, la réception est jugée sur le dernier contrôle", () => {
    const base = { ...perfect(), receptionsExpected: null };
    expect(visiteBlanche({ ...base, receptionsTotal: 0, receptionLastDays: null }).gaps[0]).toMatchObject({
      id: "reception-controles",
      severity: "majeur",
      title: "Aucun contrôle à réception enregistré",
    });
    expect(visiteBlanche({ ...base, receptionLastDays: 3 }).gaps).toEqual([]);
  });

  it("pas de laboratoire : un simple conseil, sans effet sur le niveau", () => {
    const r = visiteBlanche({ ...perfect(), lab: { ...LABO, contract: false, visits12m: 0 } });
    expect(r.level).toBe("tres_satisfaisant");
    expect(r.gaps).toEqual([expect.objectContaining({ id: "autocontroles-labo", severity: "conseil" })]);
  });

  it("les écarts sont triés du plus grave au conseil", () => {
    const r = visiteBlanche({
      ...perfect(),
      openedExpired: 1,
      cleaningTasks: 0,
      oilLastDays: 10,
      lab: { ...LABO, contract: false, visits12m: 0 },
    });
    expect(r.gaps.map((g) => g.severity)).toEqual(["urgent", "majeur", "mineur", "conseil"]);
  });
});

describe("completionOf", () => {
  const grid: DailyGrid = {
    days: [
      { day: "2026-12-01", open: true, today: false },
      { day: "2026-12-02", open: false, today: false },
      { day: "2026-12-03", open: true, today: false },
    ],
    rows: [
      {
        module: "temperatures",
        label: "",
        href: "",
        cells: [
          { done: 4, expected: 4 },
          { done: 0, expected: 4 },
          { done: 1, expected: 4 },
        ],
      },
      {
        module: "receptions",
        label: "",
        href: "",
        cells: [
          { done: 2, expected: null },
          { done: 0, expected: null },
          { done: 0, expected: null },
        ],
      },
    ],
  };
  it("compte les jours ouverts seulement, plafonne au prévu et compte les jours avec un oubli", () => {
    expect(completionOf(grid, "temperatures")).toEqual({ done: 5, expected: 8, expectedDays: 2, missedDays: 1 });
  });
  it("renvoie null quand aucun jour n'avait d'objectif", () => {
    expect(completionOf(grid, "receptions")).toBeNull();
  });
});
