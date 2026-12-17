import { describe, expect, it } from "vitest";
import {
  checklistFromForm,
  cleaningFromForm,
  failedActions,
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
