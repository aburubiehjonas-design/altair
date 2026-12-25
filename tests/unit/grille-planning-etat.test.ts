import { describe, expect, it, vi } from "vitest";
import { createGridStore } from "@/lib/team/grid-store";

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
});
