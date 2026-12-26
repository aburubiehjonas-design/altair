import { describe, expect, it, vi } from "vitest";
import { ALL_MAX, PAGE, shownLines } from "@/lib/purchasing/mercuriale-pages";
import { oncePerPair } from "@/lib/cache/memo";
import { labelSimilarity } from "@/lib/finance";
import { lateEntryText } from "@/lib/haccp/offline-time";
import { lirePage } from "../lire-page";

describe("très gros restaurant (tour 93)", () => {
  it("« Tout afficher » s'arrête à une limite, et l'écran dit combien de lignes restent (C13-207)", () => {
    const lines = Array.from({ length: 10_000 }, (_, i) => i);
    expect(shownLines(lines, "tout")).toEqual(lines.slice(0, ALL_MAX));
    expect(shownLines(lines, 2)).toEqual(lines.slice(PAGE, 2 * PAGE));
    expect(shownLines(lines.slice(0, 120), "tout")).toHaveLength(120);
    expect(lirePage("src/app/(app)/achats/mercuriales/page.tsx")).toContain("data-mercuriale-beyond");
  });

  it("« saisi en retard » ne prépare pas un format de date à chaque ligne (C13-208)", () => {
    const perLine = vi.spyOn(Date.prototype, "toLocaleString");
    const text = lateEntryText("2026-11-10T08:00:00Z", "2026-11-10T10:30:00Z");
    expect(text).toContain("10/11/2026");
    expect(text).toContain("11:30");
    expect(perLine).not.toHaveBeenCalled();
    perLine.mockRestore();
  });
});

describe("grand tableau de commandes (C13-206)", () => {
  it("chaque paire de noms n'est comparée qu'une fois, avec la même réponse", () => {
    let calls = 0;
    const similarity = oncePerPair((a, b) => {
      calls++;
      return labelSimilarity(a, b);
    });
    const names = ["Metro", "Metro Boissons", "Brasserie du Nord", "a|b", "a", "b"];
    for (let i = 0; i < 500; i++)
      for (const a of names) for (const b of names) expect(similarity(a, b)).toBe(labelSimilarity(a, b));
    expect(calls).toBe(names.length ** 2);
  });
});
