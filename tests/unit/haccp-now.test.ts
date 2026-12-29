import { describe, expect, it } from "vitest";
import {
  buildNowList,
  dueLabel,
  lateBanner,
  normalizeTimes,
  openSlots,
  readingSlots,
  taskState,
  tasksToAlert,
  type NowInput,
} from "@/lib/haccp/now";
import { whyFor } from "@/lib/haccp/why";

const base: NowInput = {
  nowHHMM: "10:30",
  query: "?e=x",
  readingTimes: [],
  equipment: [],
  cleaning: [],
  checklists: [],
  deliveries: { expected: 0, controlled: 0 },
};

describe("À faire maintenant (v0.383)", () => {
  it("heures des tournées : réglées si elles suffisent, sinon par défaut", () => {
    expect(readingSlots([], 2)).toEqual(["11:00", "19:00"]);
    expect(readingSlots(["08:30", "18:00"], 2)).toEqual(["08:30", "18:00"]);
    expect(readingSlots(["08:30", "12:00", "15:00", "18:00"], 2)).toEqual(["08:30", "18:00"]);
    expect(readingSlots(["08:30", "12:00", "15:00", "18:00"], 1)).toEqual(["08:30"]);
    expect(readingSlots(["08:30"], 3)).toEqual(["09:00", "14:00", "19:00"]);
    expect(normalizeTimes(["18:00", "08:30", "18:00", "25:00", "x", ""])).toEqual(["08:30", "18:00"]);
    // C01-101 : la tournée de fermeture à 1 h vient après celle de 11 h, elle n'est pas la première du jour.
    expect(normalizeTimes(["01:00", "11:00"])).toEqual(["11:00", "01:00"]);
    expect(readingSlots(["01:00", "11:00", "18:00"], 1)).toEqual(["11:00"]);
  });

  it("état : en retard passé l'heure, maintenant dans l'heure ou sans heure, plus tard sinon", () => {
    expect(taskState("10:00", "10:30")).toBe("en_retard");
    expect(taskState("11:00", "10:30")).toBe("maintenant");
    expect(taskState("19:00", "10:30")).toBe("plus_tard");
    expect(taskState(null, "10:30")).toBe("maintenant");
  });

  it("une tournée regroupe les équipements de la même heure ; un relevé fait couvre la première heure", () => {
    const list = buildNowList({
      ...base,
      equipment: [
        { id: "a", name: "Frigo 1", kind: "refrigerateur", perDay: 2, todayCount: 0 },
        { id: "b", name: "Congélateur", kind: "congelateur", perDay: 2, todayCount: 1 },
      ],
    });
    expect(list.map((t) => [t.key, t.detail, t.state])).toEqual([
      ["releve:11:00", "Frigo 1", "maintenant"],
      ["releve:19:00", "Frigo 1, Congélateur", "plus_tard"],
    ]);
    expect(list[0]!.why).toBe(whyFor("releve", ["refrigerateur"]));
    expect(list[1]!.why.why).toMatch(/−18 °C/);
  });

  it("C01-212 : la tournée du matin oubliée, le relevé du soir couvre bien celle du soir", () => {
    const deux = ["11:00", "19:00"];
    expect(openSlots(deux, 1, ["19:05"])).toEqual(["11:00"]);
    expect(openSlots(deux, 1, ["18:10"])).toEqual(["11:00"]);
    // Rattrapée à 15 h ou faite en avance à 8 h : c'est celle de 11 h, le soir reste à faire.
    expect(openSlots(deux, 1, ["15:00"])).toEqual(["19:00"]);
    expect(openSlots(deux, 1, ["08:00"])).toEqual(["19:00"]);
    expect(openSlots(deux, 2, ["19:10", "19:05"])).toEqual([]);
    expect(openSlots(deux, 3, ["09:00", "12:00", "19:00"])).toEqual([]);
    expect(openSlots(["11:00", "23:30"], 1, ["24:30"])).toEqual(["11:00"]);
    const frigo = { id: "a", name: "Frigo 1", kind: "refrigerateur", perDay: 2, todayCount: 1, readTimes: ["19:05"] };
    const list = buildNowList({ ...base, nowHHMM: "19:40", equipment: [frigo] });
    expect(list.map((t) => [t.key, t.state])).toEqual([["releve:11:00", "en_retard"]]);
  });

  it("ordre : en retard d'abord, puis maintenant, puis plus tard ; listes faites et livraisons contrôlées retirées", () => {
    const list = buildNowList({
      ...base,
      cleaning: [
        { id: "c1", name: "Plan de travail", zone: "Cuisine", dueBy: "10:00", method: null },
        { id: "c2", name: "Sols", zone: "Cuisine", dueBy: "23:00", method: "Dégraissant" },
      ],
      checklists: [
        { id: "l1", name: "Ouverture", dueBy: "09:30", doneToday: false },
        { id: "l2", name: "Fermeture", dueBy: "23:30", doneToday: true },
      ],
      deliveries: { expected: 2, controlled: 1 },
    });
    expect(list.map((t) => t.key)).toEqual(["liste:l1", "nettoyage:c1", "reception", "nettoyage:c2"]);
    expect(list.find((t) => t.key === "nettoyage:c1")!.cleaningTaskId).toBe("c1");
    expect(list.find((t) => t.key === "reception")!.title).toBe("Livraison à contrôler");
    expect(list.find((t) => t.key === "nettoyage:c2")!.detail).toBe("Cuisine");
  });

  it("rappel : seulement après le délai choisi, jamais sans heure ni si désactivé", () => {
    const list = buildNowList({
      ...base,
      nowHHMM: "11:40",
      cleaning: [
        { id: "c1", name: "Hotte", zone: "Cuisine", dueBy: "11:00", method: null },
        { id: "c2", name: "Frites", zone: "Cuisine", dueBy: "11:20", method: null },
        { id: "c3", name: "Sans heure", zone: "Cuisine", dueBy: null, method: null },
      ],
    });
    expect(tasksToAlert(list, "11:40", 30).map((t) => t.key)).toEqual(["nettoyage:c1"]);
    expect(tasksToAlert(list, "11:40", 15).map((t) => t.key)).toEqual(["nettoyage:c1", "nettoyage:c2"]);
    expect(tasksToAlert(list, "11:40", null)).toEqual([]);
  });

  it("C07-202 : un rappel qui tomberait après 4 h part avant la fin de la journée HACCP", () => {
    const list = (now: string) =>
      buildNowList({
        ...base,
        nowHHMM: now,
        cleaning: [{ id: "c1", name: "Plonge", zone: "Cuisine", dueBy: "02:30", method: null }],
      });
    const rappel = (now: string, after: number | null) => tasksToAlert(list(now), now, after).length;
    // Délai tenu dans la journée : rien ne change.
    expect([rappel("26:59", 30), rappel("27:00", 30)]).toEqual([0, 1]);
    // 2 h 30 + 2 h = 4 h 30, déjà le lendemain : dernier moment à 3 h 40.
    expect([rappel("27:39", 120), rappel("27:40", 120), rappel("27:55", 120)]).toEqual([0, 1, 1]);
    // Jamais avant l'heure limite, ni quand le rappel est coupé.
    expect([rappel("26:29", 0), rappel("27:55", null)]).toEqual([0, 0]);
  });

  it("libellé de l'heure limite", () => {
    expect(dueLabel({ dueBy: "11:00", state: "maintenant" }, "10:30")).toBe("Avant 11\u00a0h\u00a000");
    expect(dueLabel({ dueBy: "11:00", state: "en_retard" }, "11:25")).toBe("11\u00a0h\u00a000 · retard 25 min");
    expect(dueLabel({ dueBy: "11:00", state: "en_retard" }, "13:00")).toBe("11\u00a0h\u00a000 · en retard");
    // À l'heure pile, « retard 0 min » n'apprenait rien (tour 220).
    expect(dueLabel({ dueBy: "11:00", state: "en_retard" }, "11:00")).toBe("11\u00a0h\u00a000 · en retard");
    expect(dueLabel({ dueBy: null, state: "maintenant" }, "13:00")).toBe("Dès que possible");
  });
});

describe("Heures par défaut (H-20)", () => {
  it("heure réglée gardée, sinon ouverture 11 h, fermeture 23 h 30, le reste 15 h ou l'heure de l'établissement", async () => {
    const { effectiveDueBy, DEFAULT_DUE_BY } = await import("@/lib/haccp/now");
    expect(effectiveDueBy("09:30", "Ouverture")).toBe("09:30");
    expect(effectiveDueBy(null, "Liste d'ouverture")).toBe("11:00");
    expect(effectiveDueBy(null, "Fermeture cuisine")).toBe("23:30");
    expect(effectiveDueBy(null, "Hotte et filtres")).toBe(DEFAULT_DUE_BY);
    expect(effectiveDueBy(null, "Hotte et filtres", "16:00")).toBe("16:00");
    expect(effectiveDueBy("8h", "Plonge", "x")).toBe("15:00");
  });
  it("plus aucune tâche « Dès que possible » sauf les livraisons", () => {
    const list = buildNowList({
      ...base,
      nowHHMM: "10:00",
      cleaning: [{ id: "c", name: "Plonge", zone: "Cuisine", dueBy: null, method: null }],
      checklists: [{ id: "l", name: "Contrôles", dueBy: null, doneToday: false }],
    });
    expect(list.every((t) => t.dueBy === "15:00" && t.state === "plus_tard")).toBe(true);
  });
});

describe("bandeau des retards (C08-237)", () => {
  const t = (state: "en_retard" | "maintenant", count?: number) =>
    ({ kind: "temperatures", title: "T", state, count }) as unknown as Parameters<typeof lateBanner>[0][number];
  it("dit aussi les contrôles, dans l'unité de l'accueil, quand une tâche en regroupe plusieurs", () => {
    expect(lateBanner([t("en_retard", 3), t("en_retard", 3), t("en_retard"), t("maintenant", 9)])).toBe(
      "3 tâches en retard, soit 7 contrôles",
    );
    expect(lateBanner([t("en_retard"), t("en_retard")])).toBe("2 tâches en retard");
    expect(lateBanner([t("en_retard")])).toBe("1 tâche en retard");
  });
});
