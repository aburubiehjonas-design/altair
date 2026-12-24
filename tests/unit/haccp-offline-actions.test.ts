import { describe, expect, it } from "vitest";
import {
  checklistFromForm,
  coolingFromForm,
  cleaningFromForm,
  failedActions,
  oilProblem,
  pendingActions,
  readActions,
  writeActions,
} from "@/lib/haccp/offline-actions";

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const now = new Date("2026-12-14T10:00:00Z");

describe("Nettoyage et listes hors ligne (H-12)", () => {
  it("nettoyage : postes cochés gardés une fois, sans poste rien", () => {
    const f = new FormData();
    f.set("establishmentId", "e");
    f.append("taskId", "a");
    f.append("taskId", "a");
    f.append("taskId", "b");
    const a = cleaningFromForm(f, uuid, now)!;
    expect(a.payload).toEqual({ kind: "nettoyage", taskIds: ["a", "b"], comment: "" });
    expect(a.at).toBe(now.toISOString());
    const empty = new FormData();
    empty.set("establishmentId", "e");
    expect(cleaningFromForm(empty, uuid, now)).toBeNull();
  });
  it("liste : toutes les réponses obligatoires", () => {
    const f = new FormData();
    f.set("templateId", "t");
    f.set("count", "2");
    f.set("r:0", "oui");
    f.set("r:1", "non");
    f.set("c:1", " refait ");
    expect(checklistFromForm(f, "e", "Ouverture", uuid, now)!.payload).toEqual({
      kind: "liste",
      templateId: "t",
      answers: [
        { answer: "oui", comment: "" },
        { answer: "non", comment: "refait" },
      ],
      comment: "",
    });
    f.set("r:1", "");
    expect(checklistFromForm(f, "e", "Ouverture", uuid, now)).toBeNull();
  });
  it("file : relue telle quelle, entrées abîmées ignorées, refusées comptées à part", () => {
    const s = mem();
    const f = new FormData();
    f.set("establishmentId", "e");
    f.append("taskId", "a");
    const a = cleaningFromForm(f, uuid, now)!;
    expect(writeActions(s, [a, { ...a, id: "x", error: "Poste archivé" }])).toBe(true);
    s.setItem("altair:haccp:actions-hors-ligne:v1", JSON.stringify([...readActions(s), { id: 1 }, null]));
    const q = readActions(s);
    expect(q).toHaveLength(2);
    expect(pendingActions(q)).toBe(1);
    expect(failedActions(q)).toHaveLength(1);
    s.setItem("altair:haccp:actions-hors-ligne:v1", "{pas du json");
    expect(readActions(s)).toEqual([]);
  });
});

describe("HACCP-09 : mesure de refroidissement gardée sans réseau", () => {
  it("point ou fin, avec l'heure de l'appareil, relu après rechargement", () => {
    const f = new FormData();
    f.set("id", "c1");
    f.set("temperature", "12.5");
    f.set("note", " remué ");
    f.set("intent", "fin");
    f.set("correctiveAction", "");
    const now = new Date("2026-12-17T10:00:00Z");
    const a = coolingFromForm(f, "e1", "Blanquette", () => "u1", now)!;
    expect(a.label).toBe("Fin de refroidissement : Blanquette 12,5 °C");
    expect(a.payload).toEqual({
      kind: "refroidissement",
      coolingId: "c1",
      temperature: "12.5",
      note: "remué",
      finish: true,
      correctiveAction: "",
    });
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    writeActions(store, [a]);
    expect(readActions(store)).toHaveLength(1);
    f.delete("temperature");
    expect(coolingFromForm(f, "e1", "Blanquette", () => "u2", now)).toBeNull();
  });
  it("C01-088 : contrôle d'huile vérifié avant d'être gardé", () => {
    const p = (o: Record<string, string>) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ kind: "controle", ...o })) f.set(k, v);
      return oilProblem(f, "175", "25");
    };
    expect(p({})).toMatch(/saisissez/);
    expect(p({ kind: "changement" })).toBeNull();
    expect(p({ temperature: "35O" })).toMatch(/impossible/i);
    expect(p({ polarPct: "250" })).toMatch(/entre 0 et 100/);
    expect(p({ temperature: "170 °C", polarPct: "20 %" })).toBeNull();
    expect(p({ polarPct: "28", correctiveAction: "ok" })).toMatch(/quelques mots/);
    expect(p({ polarPct: "28", correctiveAction: "huile changée ce soir" })).toBeNull();
  });
});
