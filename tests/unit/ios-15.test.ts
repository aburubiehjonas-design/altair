import { readFileSync, readdirSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signalApres } from "@/lib/web/demande-json";

/** iOS 15 n'a pas `AbortSignal.timeout` : l'appel échoue aussitôt, et le message « Pas de réseau » ne s'affichait jamais. */
describe("Anciens iPhone (iOS 15)", () => {
  afterEach(() => void vi.useRealTimers());

  it("signalApres abandonne au bout du délai, pas avant", () => {
    vi.useFakeTimers();
    const s = signalApres(3000);
    vi.advanceTimersByTime(2999);
    expect(s.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(s.aborted).toBe(true);
  });

  it("aucun composant du navigateur n'appelle AbortSignal.timeout", () => {
    const fautifs = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f))
      .filter((f) => {
        const t = readFileSync(`src/${f}`, "utf8");
        return /^\s*["']use client["']/.test(t) && t.includes("AbortSignal.timeout(");
      });
    expect(fautifs).toEqual([]);
  });
});
