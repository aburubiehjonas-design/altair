import { describe, expect, it } from "vitest";
import { isPlacePhoto, templateDraft, type PostFacts } from "@/lib/google-posts/rules";
import { checkPost, firstBlocking, propose, type Subject, type XhsFacts } from "@/lib/xiaohongshu/rules";

const INFO = {
  name: "Le Fictif",
  city: "Paris",
  postalCode: "75011",
  style: "brasserie",
  today: "2026-12-20",
} as never;
const photo = (title: string, key = "a") =>
  templateDraft({ source: "photo", key, title, mediaId: "m" } as PostFacts, INFO).summary;

describe("photo du lieu ou de l'équipe : rien à goûter (C04-226)", () => {
  it("terrasse, salle, brigade : un texte d'accueil ; un plat garde le sien", () => {
    for (const t of ["Terrasse 2", "Brigade au passe", "Salle un soir de jazz", "Notre équipe"])
      for (const k of ["a", "b", "c", "d", "e"]) {
        expect(photo(t, k), t).not.toMatch(/goûter|savourer|découvrir|tenter|😋/);
        expect(photo(t, k), t).toMatch(/, chez Le Fictif/);
      }
    for (const t of ["Burger en terrasse", "Blanquette de veau", "Tartare", "Baron d'agneau", "Tablette de chocolat"])
      expect(isPlacePhoto(t), t).toBe(false);
  });
  it("les photos de plats ne se ressemblent pas toutes", () => {
    const texts = Array.from({ length: 40 }, (_, i) => photo("Blanquette de veau", `m:2026-01-${i}`));
    expect(new Set(texts).size).toBeGreaterThanOrEqual(10);
  });
});

describe("Xiaohongshu : deux publications de suite ne disent pas la même chose (C04-227)", () => {
  for (const paris of [true, false])
    for (const french of [true, false])
      it(`textes valables, titres et phrases différents (Paris ${paris}, cuisine française ${french})`, () => {
        const f = { paris, french, hoursZh: null, hoursFr: null, address: null } as XhsFacts;
        const subjects: Subject[] = [
          { kind: "ambiance" },
          { kind: "plat", name: "Tartare", zh: "鞑靼牛肉", price: null },
        ];
        for (const s of subjects) {
          const all = [0, 1, 2].map((n) => propose(s, f, n));
          expect(new Set(all.map((p) => p.body)).size).toBe(3);
          expect(new Set(all.map((p) => p.fr)).size).toBe(3);
          for (const p of all)
            expect(
              firstBlocking(
                checkPost({
                  kind: s.kind,
                  title: p.title,
                  body: p.body,
                  tags: p.selected,
                  photos: 1,
                  at: new Date("2026-12-22T11:00:00Z"),
                  now: new Date("2026-12-20T11:00:00Z"),
                  closedDays: [],
                }),
              ),
            ).toBeFalsy();
        }
        expect(new Set([0, 1, 2].map((n) => propose(subjects[0]!, f, n).title)).size).toBe(3);
        expect(propose(subjects[0]!, f, 3)).toEqual(propose(subjects[0]!, f));
      });
});
