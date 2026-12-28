import { describe, expect, it } from "vitest";
import { activeAt, correctiveTextProblem, offlineCorrectiveText, splitSteps } from "@/lib/haccp/corrective-text";
import {
  checklistFromForm,
  cleaningFromForm,
  coolingFromForm,
  oilFromForm,
  oilProblem,
  readActions,
  writeActions,
} from "@/lib/haccp/offline-actions";
import {
  dureeEcoulee,
  dureeMinutes,
  minutesEntamees,
  repasDuMoment,
  serviceDay,
  serviceHHMM,
} from "@/lib/haccp/service-time";

/** Saisies HACCP gardées sans réseau, textes d'action et heures de service, à chaque limite. Données fictives. */
const NOW = new Date("2026-12-15T12:00:00Z");
const form = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x);
  return f;
};
const id = () => "id-1";

describe("action corrective", () => {
  it("10 signes, deux mots et 8 lettres au moins", () => {
    expect(correctiveTextProblem("porte ferm")).toBeNull();
    for (const t of ["porte fer", "refermeraussitot", "ab cd 12345", "   ", null])
      expect(correctiveTextProblem(t), String(t)).not.toBeNull();
    expect(correctiveTextProblem("abcd efg 1")).not.toBeNull();
    expect(correctiveTextProblem("abcd efgh ")).not.toBeNull();
    expect(correctiveTextProblem("abcd efgh1")).toBeNull();
  });
  it("sans réseau : gardée même trop courte, coupée à 200 signes", () => {
    expect(offlineCorrectiveText(" Porte refermée aussitôt ")).toBe("Porte refermée aussitôt");
    expect(offlineCorrectiveText("jeté")).toBe("« jeté » : à préciser (saisi sans réseau)");
    expect(offlineCorrectiveText(" ")).toBe("Action non indiquée : à préciser (saisi sans réseau)");
    expect(offlineCorrectiveText("x".repeat(201))).toBe(`« ${"x".repeat(200)} » : à préciser (saisi sans réseau)`);
  });
  it("fiche retirée après la saisie seulement", () => {
    expect([activeAt(null, null), activeAt(NOW, null), activeAt(NOW, NOW)]).toEqual([true, false, false]);
    expect(activeAt(NOW.toISOString(), new Date(+NOW - 1))).toBe(true);
  });
  it("consignes séparées à partir de deux qui se suivent", () => {
    expect(splitSteps("Froid coupé. 1. Fermer. 2. Appeler le 3 rue. 3. Noter.")).toEqual({
      intro: "Froid coupé.",
      steps: ["Fermer.", "Appeler le 3 rue.", "Noter."],
    });
    for (const t of ["Mesuré 3. Produits jetés", "1. Fermer", "2. Fermer 3. Appeler"])
      expect(splitSteps(t)).toEqual({ intro: t, steps: [] });
  });
});

describe("saisies gardées sur l'appareil", () => {
  it("nettoyage : postes sans doublon, rien sans poste", () => {
    expect(cleaningFromForm(form({ taskId: ["", ""] }), id, NOW)).toBeNull();
    expect(cleaningFromForm(form({ establishmentId: "r1", taskId: ["a", "a"], comment: " vu " }), id, NOW)).toEqual({
      id: "id-1",
      establishmentId: "r1",
      at: "2026-12-15T12:00:00.000Z",
      label: "Nettoyage",
      payload: { kind: "nettoyage", taskIds: ["a"], comment: "vu" },
    });
    expect(cleaningFromForm(form({ taskId: ["a", "b"] }), id, NOW)!.label).toBe("2 postes de nettoyage");
  });
  it("liste : toutes les réponses ou rien, 100 au plus", () => {
    const l = (o: Record<string, string | string[]>) => checklistFromForm(form(o), "r1", "Ouverture", id, NOW);
    expect(
      l({ templateId: "t", count: "2", "r:0": "oui", "r:1": "non", "c:1": " sale ", label: ["A", "B"] }),
    ).toMatchObject({
      label: "Ouverture",
      payload: {
        templateId: "t",
        answers: [
          { answer: "oui", comment: "" },
          { answer: "non", comment: "sale" },
        ],
        labels: ["A", "B"],
      },
    });
    expect([l({ count: "2", "r:0": "oui" }), l({}), l({ count: "0" }), l({ count: "1", "r:0": "peut-être" })]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    const cent = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`r:${i}`, "na"]));
    expect(l({ ...cent, count: "150" })!.payload).toMatchObject({ kind: "liste" });
  });
  it("refroidissement et huile : textes écrits à la française", () => {
    const f = (o = {}) =>
      coolingFromForm(form({ id: "c", temperature: "9.5", ...o }), "r1", "Riz", id, NOW)?.label ?? null;
    expect([f(), f({ intent: "fin" }), f({ temperature: " " }), f({ id: "" })]).toEqual([
      "Mesure de refroidissement : Riz 9,5 °C",
      "Fin de refroidissement : Riz 9,5 °C",
      null,
      null,
    ]);
    const o = (x: Record<string, string>) => oilFromForm(form(x), "r1", "Bac 1", id, NOW)?.label ?? null;
    const base = { equipmentId: "e", kind: "controle" };
    expect([
      o({ ...base, temperature: "175.5", polarPct: "12.5" }),
      o(base),
      o({ equipmentId: "e" }),
      o({ kind: "controle" }),
    ]).toEqual(["Huile : Bac 1 175,5 °C 12,5 %", "Huile : Bac 1", null, null]);
  });
  it("huile : une faute de saisie se dit tout de suite", () => {
    const p = (o: Record<string, string>) => oilProblem(form({ kind: "controle", ...o }), "175", "25");
    expect(p({})).toContain("saisissez la température ou le taux");
    expect(p({ temperature: "999" })).toContain("impossible");
    expect(p({ temperature: "175 °C", polarPct: "25 %" })).toBeNull();
    expect(oilProblem(form({ kind: "vidange" }), "175", "25")).toBeNull();
  });
  it("mémoire de l'appareil abîmée, absente ou pleine", () => {
    const bon = (kind: string) => ({ id: "1", at: "x", payload: { kind } });
    const lire = (v: unknown) =>
      readActions({ getItem: () => (typeof v === "string" ? v : JSON.stringify(v)), setItem() {} });
    const quatre = ["nettoyage", "liste", "refroidissement", "huile"].map(bon);
    expect(
      lire([
        ...quatre,
        bon("autre"),
        null,
        3,
        { id: 1, at: "x", payload: {} },
        { id: "1", payload: {} },
        { id: "1", at: "x" },
      ]),
    ).toEqual(quatre);
    expect([lire("{"), lire({}), readActions(null)]).toEqual([[], [], []]);
    expect(writeActions(null, [])).toBe(false);
    expect(writeActions({ getItem: () => null, setItem() {} }, [])).toBe(true);
    const pleine = () => {
      throw new Error("plein");
    };
    expect(writeActions({ getItem: () => null, setItem: pleine }, [])).toBe(false);
  });
});

describe("heures de service", () => {
  const paris = (t: string) => new Date(`2026-12-15T${t}+01:00`);
  it("la journée change à 4 h, le repas à 16 h", () => {
    expect([serviceDay(paris("03:59:00")), serviceDay(paris("04:00:00"))]).toEqual(["2026-12-14", "2026-12-15"]);
    expect([serviceHHMM(paris("00:30:00")), serviceHHMM(paris("03:59:00")), serviceHHMM(paris("04:00:00"))]).toEqual([
      "24:30",
      "27:59",
      "04:00",
    ]);
    expect(["00:30:00", "15:59:00", "16:00:00"].map((t) => repasDuMoment(paris(t)))).toEqual([
      { day: "2026-12-14", service: "soir" },
      { day: "2026-12-15", service: "midi" },
      { day: "2026-12-15", service: "soir" },
    ]);
  });
  it("durées", () => {
    expect([59, 60, 125, 2879, 2880, 4319].map(dureeMinutes)).toEqual([
      "59 min",
      "1 h 00",
      "2 h 05",
      "47 h 59",
      "2 jours",
      "2 jours",
    ]);
    expect([dureeEcoulee(2879), dureeEcoulee(2880)]).toEqual(["47 h 59 écoulées", "2 jours écoulés"]);
    expect([
      minutesEntamees(paris("10:00:00"), paris("11:00:00")),
      minutesEntamees(paris("10:00:00"), paris("11:00:20")),
    ]).toEqual([60, 61]);
  });
});
