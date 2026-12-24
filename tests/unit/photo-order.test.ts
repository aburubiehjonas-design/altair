import { describe, expect, it } from "vitest";
import { PHOTOS_PER_PAGE, newestUnusedFirst, nextThenNewest, photoPage } from "@/lib/social/photo-order";

const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const photo = (id: string, created: number, o: { rank?: number | null; lastUse?: Date | null } = {}) => ({
  id,
  createdAt: day(created),
  rank: o.rank ?? null,
  lastUse: o.lastUse ?? null,
});
const ids = (l: { id: string }[]) => l.map((p) => p.id).join("");

describe("photothèque : ordre et pages", () => {
  it("les trois prochaines, puis la photo qu'on vient d'ajouter", () => {
    const l = [
      photo("a", 1, { rank: 1 }),
      photo("b", 2, { rank: 2 }),
      photo("c", 3, { rank: 3 }),
      photo("d", 4, { rank: 4 }),
      photo("e", 9, { rank: 5 }),
    ];
    expect(ids(nextThenNewest(l))).toBe("abced");
  });
  it("choix d'une photo : jamais publiées récentes d'abord, publiées les plus anciennes ensuite", () => {
    const l = [photo("a", 1), photo("b", 5), photo("c", 9, { lastUse: day(20) }), photo("d", 2, { lastUse: day(10) })];
    expect(ids(newestUnusedFirst(l))).toBe("badc");
  });
  it("au-delà de 200 photos, la dernière ajoutée reste proposée", () => {
    const l = Array.from({ length: 600 }, (_, i) => photo(`p${i}`, i + 1));
    const r = newestUnusedFirst(l);
    expect(r).toHaveLength(200);
    expect(r[0]!.id).toBe("p599");
  });
  it("au-delà de 200 jamais publiées, des photos déjà publiées restent à reprendre (tour 16)", () => {
    const l = [
      ...Array.from({ length: 300 }, (_, i) => photo(`n${i}`, i + 1)),
      ...Array.from({ length: 60 }, (_, i) => photo(`u${i}`, 1, { lastUse: day(400 + i) })),
    ];
    const r = newestUnusedFirst(l);
    expect(r).toHaveLength(200);
    expect(r[0]!.id).toBe("n299");
    expect(r.filter((p) => p.lastUse).map((p) => p.id)[0]).toBe("u0");
    expect(r.filter((p) => p.lastUse)).toHaveLength(48);
  });
  it("page demandée ramenée entre 1 et la dernière", () => {
    const l = Array.from({ length: PHOTOS_PER_PAGE + 1 }, (_, i) => i);
    expect(photoPage(l, "2").items).toEqual([PHOTOS_PER_PAGE]);
    for (const p of ["0", "abc", "-1", undefined, ["2"]]) expect(photoPage(l, p).page).toBe(1);
    expect(photoPage(l, "99")).toMatchObject({ page: 2, pages: 2 });
    expect(photoPage([], "3")).toEqual({ items: [], page: 1, pages: 1 });
  });
});
