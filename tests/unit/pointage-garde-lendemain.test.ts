/** Appli Pointeuse, tour 24 : un pointage gardé sans réseau la veille ne bloque pas l'arrivée du lendemain. */
import { describe, expect, it } from "vitest";
import { nextAfterKept } from "@/lib/team/clock";

describe("suite d'un pointage gardé sur le téléphone", () => {
  const at = "2026-12-23T17:00:00Z"; // 18 h à Paris

  it("le jour même, et la nuit jusqu'à 5 h : la pause ou le départ", () => {
    expect(nextAfterKept({ kind: "in", at }, "2026-12-23")).toEqual(["break_start", "out"]);
    expect(nextAfterKept({ kind: "break_start", at }, "2026-12-23")).toEqual(["break_end", "out"]);
  });
  it("le lendemain, départ oublié : l'arrivée est proposée en plus", () => {
    expect(nextAfterKept({ kind: "in", at }, "2026-12-24")).toEqual(["break_start", "out", "in"]);
    expect(nextAfterKept({ kind: "break_start", at }, "2026-12-24")).toEqual(["break_end", "out", "in"]);
  });
  it("journée finie la veille : une seule arrivée", () => {
    expect(nextAfterKept({ kind: "out", at }, "2026-12-24")).toEqual(["in"]);
  });
  it("rendu avant de connaître l'heure : rien en plus", () => {
    expect(nextAfterKept({ kind: "in", at }, "")).toEqual(["break_start", "out"]);
  });
});
