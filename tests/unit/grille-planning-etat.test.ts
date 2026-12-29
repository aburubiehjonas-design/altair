import { describe, expect, it, vi } from "vitest";
import { changeSince, formPart, ownPart } from "@/lib/team/grid-memory";
import { createGridStore } from "@/lib/team/grid-store";
import type { ShiftState } from "@/lib/services/team/planning-retablir";

/** Audit 360°, C02-023 : une case du planning ne se redessine que si sa part de l'état change. */
describe("état vif de la grille du planning", () => {
  it("cocher un shift ne change que la réponse de ce shift", () => {
    const s = createGridStore<{ date: string }>();
    s.toggle("a");
    const before = s.get().selected;
    s.toggle("b");
    expect(s.get().selected).not.toBe(before);
    expect([...before]).toEqual(["a"]);
    expect([...s.get().selected]).toEqual(["a", "b"]);
    s.toggle("a");
    expect([...s.get().selected]).toEqual(["b"]);
  });

  it("ouvrir le volet garde la sélection, le shift copié et la case en saisie", () => {
    const s = createGridStore<{ date: string }>();
    s.toggle("a");
    s.set({ copied: "x", typing: "e|2026-12-21" });
    const { selected } = s.get();
    s.set({ creating: { date: "2026-12-21" } });
    expect(s.get()).toMatchObject({ copied: "x", typing: "e|2026-12-21", creating: { date: "2026-12-21" } });
    expect(s.get().selected).toBe(selected);
  });

  it("prévient ses lecteurs, plus après leur départ", () => {
    const s = createGridStore<never>();
    const f = vi.fn();
    const stop = s.subscribe(f);
    s.set({ selecting: true });
    stop();
    s.set({ selecting: false });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("« Sélectionner » : la barre tout de suite, les shifts à l'image suivante, le dernier geste gagne", () => {
    const next: (() => void)[] = [];
    const s = createGridStore<never>((f) => void next.push(f));
    s.set({ typing: "e|2026-12-21" });
    s.select(true);
    expect(s.get()).toMatchObject({ bar: true, selecting: false, typing: null });
    next.shift()!();
    expect(s.get()).toMatchObject({ bar: true, selecting: true });
    s.toggle("a");
    s.select(false);
    expect(s.get()).toMatchObject({ bar: false, selected: new Set() });
    s.select(true); // rouvert avant l'image suivante : on reste en sélection
    for (const f of next) f();
    expect(s.get()).toMatchObject({ bar: true, selecting: true });
  });

  it("grande équipe : les shifts entrent en sélection par paquets, une image chacun, le haut d'abord", () => {
    const next: (() => void)[] = [];
    const s = createGridStore<never>((f) => void next.push(f));
    const vus: number[] = [];
    const stops = Array.from({ length: 1000 }, (_, i) => s.subscribe(() => vus.push(i)));
    s.select(true);
    vus.length = 0;
    next.shift()!();
    expect(vus).toEqual(Array.from({ length: 400 }, (_, i) => i));
    expect(s.get().selecting).toBe(true); // un shift pas encore prévenu lit déjà le bon état
    stops[500]!(); // parti entre-temps : plus prévenu
    while (next.length) next.shift()!();
    expect(vus).toHaveLength(999);
    expect(new Set(vus).size).toBe(999);
  });

  it("autre restaurant affiché : plus rien de coché, de copié ni d'ouvert (C12-250)", () => {
    const s = createGridStore<{ date: string }>((f) => f());
    s.select(true);
    s.toggle("a");
    s.set({ copied: "x", creating: { date: "2026-12-21" } });
    s.leave();
    expect(s.get()).toEqual({
      creating: null,
      bar: false,
      selecting: false,
      selected: new Set(),
      copied: null,
      typing: null,
    });
    const f = vi.fn();
    s.subscribe(f);
    s.leave(); // rien à oublier : personne n'est redessiné
    expect(f).not.toHaveBeenCalled();
  });
});

/** Audit 360°, C12-249 : ce que « Annuler » garde d'un geste. */
describe("mémoire de « Annuler » sur la grille", () => {
  const photo = (est: string, ...ids: string[]) =>
    new Map(ids.map((id) => [id, { id, establishmentId: est, startTime: "09:00" } as ShiftState]));
  const armed = { before: photo("A", "a1", "a2"), shown: "A|2026-12-21", until: 5000 };

  it("retient les shifts modifiés, ajoutés et supprimés", () => {
    const now = photo("A", "a1", "a3");
    now.get("a1")!.startTime = "10:00";
    const e = changeSince(armed, "A|2026-12-21", now, 100);
    if (!e || e === "perime") throw new Error("changement attendu");
    expect(e.before.map((x) => x.id)).toEqual(["a1", "a2"]);
    expect(e.after.map((x) => x.id)).toEqual(["a1", "a3"]);
  });

  it("changer de restaurant n'est pas un changement : la semaine du nouveau n'est jamais proposée à l'annulation", () => {
    const vide = { ...armed, before: photo("A") };
    expect(changeSince(vide, "B|2026-12-21", photo("B", "b1", "b2"), 100)).toBe("perime");
  });

  it("attend tant que rien n'a bougé, et oublie après le délai ou sur une autre semaine", () => {
    expect(changeSince(armed, "A|2026-12-21", photo("A", "a1", "a2"), 100)).toBeNull();
    expect(changeSince(armed, "A|2026-12-28", photo("A", "a9"), 100)).toBe("perime");
    expect(changeSince(armed, "A|2026-12-21", photo("A", "a1"), 5001)).toBe("perime");
  });

  it("« Annuler » ne reprend que ce geste, pas ce qu'un collègue a changé entre-temps (tour 171)", () => {
    const now = photo("A", "a1", "a2", "du-collegue");
    now.get("a1")!.startTime = "10:00";
    now.get("a2")!.startTime = "19:00";
    const e = changeSince(armed, "A|2026-12-21", now, 100);
    if (!e || e === "perime") throw new Error("changement attendu");
    const mien = ownPart(e, (x) => x.id === "a1")!;
    expect([mien.before, mien.after].map((l) => l.map((x) => x.id))).toEqual([["a1"], ["a1"]]);
    expect(ownPart(e, () => false)).toBeNull();
    const { date, employeeId, team } = now.get("du-collegue")!;
    const cas = { id: "", employeeId: employeeId ?? "", team, date };
    // Formulaire d'ajout : seul un shift nouveau sur la case demandée, jamais un shift modifié ailleurs.
    expect(formPart(e, cas)!.after.map((x) => x.id)).toEqual(["du-collegue"]);
    expect(formPart(e, { ...cas, date: "2026-12-27" })).toBeNull();
    expect(formPart(e, { ...cas, id: "a2" })!.after.map((x) => x.id)).toEqual(["a2"]);
  });
});
