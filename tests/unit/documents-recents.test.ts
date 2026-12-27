import { describe, expect, it } from "vitest";
import { recentFirst } from "@/components/team/my-space/recent-first";

const now = new Date("2026-12-27T12:00:00Z");
const f = (period: string, days: number) => ({ period, createdAt: new Date(now.getTime() - days * 86_400_000) });

describe("Mes documents : ce qui vient d'arriver se voit sans rien ouvrir", () => {
  it("fiche de paie de janvier déposée aujourd'hui : en tête, les autres gardent leur ordre", () => {
    const list = [f("2026-11", 26), f("2026-10", 57), f("2026-02", 300), f("2026-01", 0)];
    expect(recentFirst(list, now).map((x) => x.period)).toEqual(["2026-01", "2026-11", "2026-10", "2026-02"]);
  });
  it("toute une année déposée le même jour : l'ordre des mois ne change pas", () => {
    const list = [f("2026-03", 1), f("2026-02", 1), f("2026-01", 1)];
    expect(recentFirst(list, now)).toEqual(list);
  });
});
