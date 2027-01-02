import { describe, expect, it } from "vitest";
import { nextStep, setupNeeded, setupProgress, setupSteps, type SetupFacts } from "@/lib/home/setup";
import { buildNowList, dueBeforeCreation, type NowInput } from "@/lib/haccp/now";
import { STARTER_EQUIPMENT } from "@/lib/haccp/starter";
import { EQUIPMENT_KINDS } from "@/lib/haccp/rules";
import { STARTER_SHIFTS } from "@/lib/team/starter-shifts";

// Audit « nouveau membre autonome » (21/12/2026) : données fictives.
const empty: SetupFacts = {
  haccp: { equipment: 0, cleaningTasks: 0, trained: false, devices: 0, readings: 0 },
  rh: { employerMissing: ["SIRET"], employees: 0, shiftTemplates: 0, shifts: 0 },
  achats: { suppliers: 0, prices: 0, ordersSent: 0 },
};

describe("Accueil › Mise en place", () => {
  it("compte neuf : les étapes des modules cochés seulement, rien de fait, la carte s'affiche", () => {
    const s = setupSteps(["haccp", "achats"], empty, "e1");
    expect(new Set(s.map((x) => x.module))).toEqual(new Set(["haccp", "achats"]));
    expect(s.every((x) => !x.done)).toBe(true);
    expect(setupNeeded(s)).toBe(true);
    expect(setupProgress(s)).toMatchObject({ done: 0, total: s.length });
    expect(nextStep(s)?.key).toBe("haccp-frigos");
    // Une étape qui en attend une autre n'a pas de lien ouvert.
    expect(s.find((x) => x.key === "haccp-releve")?.waitsFor).toBe("Après les frigos");
    expect(s.find((x) => x.key === "achats-commande")?.waitsFor).toBe("Après les prix");
  });

  it("module sans droit de paramétrage (faits null) : aucune étape", () => {
    expect(setupSteps(["haccp", "rh", "achats"], { haccp: null, rh: null, achats: null }, "e1")).toEqual([]);
  });

  it("chaque étape se coche d'après ce qui est enregistré ; la tablette facultative ne garde pas la carte", () => {
    const done: SetupFacts = {
      haccp: { equipment: 2, cleaningTasks: 14, trained: false, devices: 0, readings: 1 },
      rh: { employerMissing: [], employees: 3, shiftTemplates: 4, shifts: 12 },
      achats: { suppliers: 2, prices: 40, ordersSent: 1 },
    };
    const s = setupSteps(["haccp", "rh", "achats"], done, "e1");
    expect(s.filter((x) => !x.done).map((x) => x.key)).toEqual(["haccp-tablette"]);
    expect(setupNeeded(s)).toBe(false);
    expect(setupProgress(s).minutesLeft).toBe(0);
  });

  it("jours de fermeture d'abord, dans le premier module ouvert, sans rouvrir la carte d'un restaurant installé (C07-307)", () => {
    const s = setupSteps(["haccp", "rh"], { ...empty, joursRegles: false }, "e1");
    expect(nextStep(s)).toMatchObject({ key: "jours-ouverture", module: "haccp", href: "/haccp/heures?e=e1" });
    // Sans HACCP, la page est dans Réglages ; sans le droit de les régler, l'étape n'existe pas.
    expect(setupSteps(["achats"], { ...empty, haccp: null, joursRegles: false }, "e1")[0]).toMatchObject({
      key: "jours-ouverture",
      module: "achats",
      href: "/administration/jours?e=e1",
    });
    expect(setupSteps(["haccp"], { ...empty, joursRegles: null }, "e1")[0]!.key).toBe("haccp-frigos");
    const installe: SetupFacts = {
      haccp: { equipment: 2, cleaningTasks: 4, trained: true, devices: 0, readings: 9 },
      rh: null,
      achats: null,
      joursRegles: false,
    };
    expect(setupNeeded(setupSteps(["haccp"], installe, "e1"))).toBe(false);
    expect(setupSteps(["haccp"], { ...installe, joursRegles: true }, "e1")[0]!.done).toBe(true);
  });

  it("liens vers le bon établissement et la fiche employeur", () => {
    const s = setupSteps(["rh"], empty, "abc");
    // C07-100 : le SIRET se saisit dans « Identité », le représentant dans « Employeur ».
    expect(s.find((x) => x.key === "rh-employeur")?.href).toBe("/administration/etablissements/abc");
    const sansGerant = {
      ...empty,
      rh: { ...empty.rh!, employerMissing: ["nom du représentant (président ou gérant)", "SIRET"] },
    };
    expect(setupSteps(["rh"], sansGerant, "abc").find((x) => x.key === "rh-employeur")?.href).toBe(
      "/administration/etablissements/abc?onglet=employeur",
    );
    expect(s.find((x) => x.key === "rh-employeur")?.hint).toContain("SIRET");
    expect(s.find((x) => x.key === "rh-salaries")?.alt?.href).toBe("/equipe/importer");
  });
});

describe("HACCP › rien « en retard » avant la création", () => {
  const base: NowInput = {
    nowHHMM: "20:45",
    query: "",
    readingTimes: [],
    equipment: [],
    cleaning: [],
    checklists: [],
    deliveries: { expected: 0, controlled: 0 },
  };
  it("frigo ajouté à 20 h 40 : ni la tournée de 11 h ni celle de 19 h ne sont dues ce jour-là", () => {
    const l = buildNowList({
      ...base,
      equipment: [{ id: "f", name: "Frigo", kind: "refrigerateur", perDay: 2, todayCount: 0, since: "20:40" }],
    });
    expect(l).toEqual([]);
  });
  it("frigo ajouté à 12 h : seule la tournée de 19 h reste, et un relevé fait la couvre", () => {
    const eq = { id: "f", name: "Frigo", kind: "refrigerateur", perDay: 2, todayCount: 0, since: "12:00" };
    expect(buildNowList({ ...base, equipment: [eq] }).map((t) => t.key)).toEqual(["releve:19:00"]);
    expect(buildNowList({ ...base, equipment: [{ ...eq, todayCount: 1 }] })).toEqual([]);
  });
  it("frigo d'hier (sans heure de création) : en retard comme avant", () => {
    const l = buildNowList({
      ...base,
      equipment: [{ id: "f", name: "Frigo", kind: "refrigerateur", perDay: 2, todayCount: 0, since: null }],
    });
    expect(l.map((t) => t.state)).toEqual(["en_retard", "en_retard"]);
  });
  it("plan de nettoyage créé à 20 h : le poste dû à 15 h attend demain ; celui de 23 h 30 reste", () => {
    const l = buildNowList({
      ...base,
      cleaning: [
        { id: "a", name: "Sols", zone: "Cuisine", dueBy: null, method: null, since: "20:00" },
        { id: "b", name: "Sols fermeture", zone: "Cuisine", dueBy: null, method: null, since: "20:00" },
      ],
      checklists: [{ id: "c", name: "Ouverture", dueBy: null, doneToday: false, since: "20:00" }],
    });
    expect(l.map((t) => t.key)).toEqual(["nettoyage:b"]);
    expect(dueBeforeCreation("15:00", "15:00")).toBe(true);
    expect(dueBeforeCreation(null, "15:00")).toBe(false);
  });
});

describe("Préréglages en un clic", () => {
  it("équipements courants : types connus avec une plage de repère", () => {
    for (const x of STARTER_EQUIPMENT) {
      const k = EQUIPMENT_KINDS.find((e) => e.code === x.kind);
      expect(k, x.code).toBeTruthy();
      expect(k!.max).not.toBeNull();
    }
    expect(STARTER_EQUIPMENT.filter((x) => x.checked).map((x) => x.code)).toEqual(["frigo-cuisine", "congelateur"]);
  });
  it("horaires types : pause de 30 min au-delà de 6 h d'affilée", () => {
    const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    for (const s of STARTER_SHIFTS) {
      const first = m(s.endTime) - m(s.startTime);
      expect(first > 360 ? s.breakMinutes >= 20 : true, s.code).toBe(true);
      if (s.resumeStart && s.resumeEnd) expect(m(s.resumeEnd) - m(s.resumeStart)).toBeLessThanOrEqual(360);
    }
  });
});
