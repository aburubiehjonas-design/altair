import { describe, expect, it } from "vitest";
import { buildNowList, dueLabel, normalizeTimes, readingSlots, taskState, tasksToAlert, type NowInput } from "@/lib/haccp/now";
import { whyFor } from "@/lib/haccp/why";

const base: NowInput = { nowHHMM: "10:30", query: "?e=x", readingTimes: [], equipment: [], cleaning: [], checklists: [], deliveries: { expected: 0, controlled: 0 } };

describe("À faire maintenant (v0.383)", () => {
  it("heures des tournées : réglées si elles suffisent, sinon par défaut", () => {
    expect(readingSlots([], 2)).toEqual(["11:00", "19:00"]);
    expect(readingSlots(["08:30", "18:00"], 2)).toEqual(["08:30", "18:00"]);
    expect(readingSlots(["08:30", "12:00", "15:00", "18:00"], 2)).toEqual(["08:30", "18:00"]);
    expect(readingSlots(["08:30", "12:00", "15:00", "18:00"], 1)).toEqual(["08:30"]);
    expect(readingSlots(["08:30"], 3)).toEqual(["09:00", "14:00", "19:00"]);
    expect(normalizeTimes(["18:00", "08:30", "18:00", "25:00", "x", ""])).toEqual(["08:30", "18:00"]);
  });

  it("état : en retard passé l'heure, maintenant dans l'heure ou sans heure, plus tard sinon", () => {
    expect(taskState("10:00", "10:30")).toBe("en_retard");
    expect(taskState("11:00", "10:30")).toBe("maintenant");
    expect(taskState("19:00", "10:30")).toBe("plus_tard");
    expect(taskState(null, "10:30")).toBe("maintenant");
  });

  it("une tournée regroupe les équipements de la même heure ; un relevé fait couvre la première heure", () => {
    const list = buildNowList({ ...base, equipment: [
      { id: "a", name: "Frigo 1", kind: "refrigerateur", perDay: 2, todayCount: 0 },
      { id: "b", name: "Congélateur", kind: "congelateur", perDay: 2, todayCount: 1 },
    ] });
    expect(list.map((t) => [t.key, t.detail, t.state])).toEqual([
      ["releve:11:00", "Frigo 1", "maintenant"],
      ["releve:19:00", "Frigo 1, Congélateur", "plus_tard"],
    ]);
    expect(list[0]!.why).toBe(whyFor("releve", ["refrigerateur"]));
    expect(list[1]!.why.why).toMatch(/−18 °C/);
  });

  it("ordre : en retard d'abord, puis maintenant, puis plus tard ; listes faites et livraisons contrôlées retirées", () => {
    const list = buildNowList({ ...base,
      cleaning: [{ id: "c1", name: "Plan de travail", zone: "Cuisine", dueBy: "10:00", method: null }, { id: "c2", name: "Sols", zone: "Cuisine", dueBy: "23:00", method: "Dégraissant" }],
      checklists: [{ id: "l1", name: "Ouverture", dueBy: "09:30", doneToday: false }, { id: "l2", name: "Fermeture", dueBy: "23:30", doneToday: true }],
      deliveries: { expected: 2, controlled: 1 },
    });
    expect(list.map((t) => t.key)).toEqual(["liste:l1", "nettoyage:c1", "reception", "nettoyage:c2"]);
    expect(list.find((t) => t.key === "nettoyage:c1")!.cleaningTaskId).toBe("c1");
    expect(list.find((t) => t.key === "reception")!.title).toBe("Livraison à contrôler");
    expect(list.find((t) => t.key === "nettoyage:c2")!.detail).toBe("Cuisine");
  });

  it("rappel : seulement après le délai choisi, jamais sans heure ni si désactivé", () => {
    const list = buildNowList({ ...base, nowHHMM: "11:40", cleaning: [{ id: "c1", name: "Hotte", zone: "Cuisine", dueBy: "11:00", method: null }, { id: "c2", name: "Frites", zone: "Cuisine", dueBy: "11:20", method: null }, { id: "c3", name: "Sans heure", zone: "Cuisine", dueBy: null, method: null }] });
    expect(tasksToAlert(list, "11:40", 30).map((t) => t.key)).toEqual(["nettoyage:c1"]);
    expect(tasksToAlert(list, "11:40", 15).map((t) => t.key)).toEqual(["nettoyage:c1", "nettoyage:c2"]);
    expect(tasksToAlert(list, "11:40", null)).toEqual([]);
  });

  it("libellé de l'heure limite", () => {
    expect(dueLabel({ dueBy: "11:00", state: "maintenant" }, "10:30")).toBe("Avant 11 h 00");
    expect(dueLabel({ dueBy: "11:00", state: "en_retard" }, "11:25")).toBe("11 h 00 · retard 25 min");
    expect(dueLabel({ dueBy: "11:00", state: "en_retard" }, "13:00")).toBe("11 h 00 · en retard");
    expect(dueLabel({ dueBy: null, state: "maintenant" }, "13:00")).toBe("Dès que possible");
  });
});
