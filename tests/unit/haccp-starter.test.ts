import { describe, expect, it } from "vitest";
import { starterNeeded, starterSteps, stepOpen, type StarterFacts } from "@/lib/haccp/starter";
import { trainingObligationMet } from "@/lib/haccp/personnel";

const none: StarterFacts = { equipment: 0, cleaningTasks: 0, staff: 0, trained: false, devices: 0, readings: 0 };

describe("HACCP-002 : Pour démarrer", () => {
  it("6 étapes courtes, dans l'ordre, liées à l'établissement", () => {
    const s = starterSteps(none, "?e=x");
    expect(s.map((x) => x.key)).toEqual(["frigos", "nettoyage", "equipe", "formation", "tablette", "releve"]);
    expect(s.every((x) => x.label.split(" ").length <= 5)).toBe(true);
    expect(s.every((x) => x.href.split("#")[0]!.endsWith("?e=x"))).toBe(true);
  });
  it("affichée tant que frigos, nettoyage ou premier relevé manquent ; formation et tablette ne la bloquent pas", () => {
    expect(starterNeeded(none)).toBe(true);
    expect(starterNeeded({ ...none, equipment: 2, cleaningTasks: 3 })).toBe(true);
    expect(starterNeeded({ ...none, equipment: 2, cleaningTasks: 3, readings: 1 })).toBe(false);
  });
  it("le paramétrage est réservé au responsable ; le relevé attend un frigo", () => {
    const s = starterSteps(none);
    const by = (k: string) => s.find((x) => x.key === k)!;
    expect(stepOpen(by("frigos"), none, false)).toBe(false);
    expect(stepOpen(by("frigos"), none, true)).toBe(true);
    expect(stepOpen(by("releve"), none, true)).toBe(false);
    expect(stepOpen(by("releve"), { ...none, equipment: 1 }, false)).toBe(true);
    // C07-243 : un compte qui consulte sans saisir n'ouvre pas la page des relevés.
    expect(stepOpen(by("releve"), { ...none, equipment: 1 }, false, false)).toBe(false);
    const done = starterSteps({ ...none, equipment: 1 }).find((x) => x.key === "frigos")!;
    expect(done.done).toBe(true);
    expect(stepOpen(done, { ...none, equipment: 1 }, true)).toBe(false);
  });
});

describe("HACCP-004 : une personne formée suffit", () => {
  it("obligation remplie dès une personne formée, quel que soit l'effectif", () => {
    expect(trainingObligationMet({ staff: 12, trained: 1 })).toBe(true);
    expect(trainingObligationMet({ staff: 12, trained: 0 })).toBe(false);
    expect(trainingObligationMet({ staff: 0, trained: 0 })).toBe(false);
  });
});
