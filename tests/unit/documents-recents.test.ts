import { describe, expect, it } from "vitest";
import { isRecent, topFirst } from "@/components/team/my-space/recent-first";

const now = new Date("2026-12-27T12:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
const f = (period: string, days: number) => ({ period, createdAt: ago(days) });
const files = (list: ReturnType<typeof f>[]) => topFirst(list, (x) => isRecent(x.createdAt, now));

describe("Mon espace : ce qui vient d'arriver se voit sans rien ouvrir", () => {
  it("fiche de paie de janvier déposée aujourd'hui : en tête, les autres gardent leur ordre", () => {
    const list = [f("2026-11", 26), f("2026-10", 57), f("2026-02", 300), f("2026-01", 0)];
    expect(files(list).map((x) => x.period)).toEqual(["2026-01", "2026-11", "2026-10", "2026-02"]);
  });
  it("toute une année déposée le même jour : l'ordre des mois ne change pas", () => {
    const list = [f("2026-03", 1), f("2026-02", 1), f("2026-01", 1)];
    expect(files(list)).toEqual(list);
  });
  it("réponse d'aujourd'hui à une vieille demande : après celles en attente, avant les autres", () => {
    const rows = [
      { id: "attente", decidedAt: null },
      { id: "récente", decidedAt: ago(30) },
      { id: "vieille", decidedAt: ago(0) },
    ];
    const top = topFirst(rows, (r) => r.id === "attente" || isRecent(r.decidedAt, now));
    expect(top.map((r) => r.id)).toEqual(["attente", "vieille", "récente"]);
  });
  it("sans date, ou au-delà d'une semaine : la ligne reste à sa place", () => {
    expect(isRecent(null, now)).toBe(false);
    expect(isRecent(ago(8), now)).toBe(false);
  });
});
