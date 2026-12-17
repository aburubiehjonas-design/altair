import { describe, expect, it } from "vitest";
import { OFFLINE_KEY, batchFromForm, pendingCount, readQueue, writeQueue } from "@/lib/haccp/offline-queue";

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

describe("file des relevés hors ligne", () => {
  it("lit le formulaire : seules les lignes remplies, un identifiant par relevé, heure de l'appareil", () => {
    const f = new FormData();
    f.set("establishmentId", "est-1");
    for (const id of ["a", "b", "c"]) f.append("equipmentId", id);
    f.set("t:a", "3,5");
    f.set("t:b", "");
    f.set("t:c", "-19");
    f.set("a:c", "Porte refermée");
    f.set("c:a", "ok");
    let n = 0;
    const b = batchFromForm(f, () => `id-${++n}`, new Date("2026-12-01T08:00:00Z"))!;
    expect(b.establishmentId).toBe("est-1");
    expect(b.readAt).toBe("2026-12-01T08:00:00.000Z");
    expect(b.entries).toEqual([
      { equipmentId: "a", temperature: "3,5", correctiveAction: "", comment: "ok", clientRef: "id-1" },
      { equipmentId: "c", temperature: "-19", correctiveAction: "Porte refermée", comment: "", clientRef: "id-3" },
    ]);
    const empty = new FormData();
    empty.append("equipmentId", "a");
    expect(batchFromForm(empty, () => "x", new Date())).toBeNull();
  });
  it("stockage : aller-retour, contenu illisible ignoré, stockage absent", () => {
    const s = mem();
    expect(readQueue(s)).toEqual([]);
    const q = [
      {
        id: "1",
        establishmentId: "e",
        readAt: "2026-12-01T08:00:00Z",
        entries: [{ equipmentId: "a", temperature: "3", correctiveAction: "", comment: "", clientRef: "r" }],
      },
    ];
    expect(writeQueue(s, q)).toBe(true);
    expect(readQueue(s)).toEqual(q);
    expect(pendingCount(q, "e")).toBe(1);
    expect(pendingCount(q, "autre")).toBe(0);
    s.m.set(OFFLINE_KEY, "{pas du json");
    expect(readQueue(s)).toEqual([]);
    expect(readQueue(null)).toEqual([]);
    expect(writeQueue(null, q)).toBe(false);
  });
});
