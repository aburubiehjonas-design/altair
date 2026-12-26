import { describe, expect, it } from "vitest";
import { EDITABLE, REPRISES, STATUSES, contenuRepris } from "@/lib/google-posts/rules";

describe("« Reprendre ce texte » d'une actualité Google (appli MARKETING, tour 62)", () => {
  it("aucune actualité sans issue : elle se modifie, se reprend, ou part à l'instant", () => {
    for (const s of Object.keys(STATUSES) as (keyof typeof STATUSES)[])
      expect([s, EDITABLE.includes(s) || REPRISES.includes(s) || s === "publishing"]).toEqual([s, true]);
  });
  it("garde les dates à venir, retire celles d'un événement fini", () => {
    const p = { summary: "Soirée jazz", eventStartDate: "2026-12-20", eventEndDate: "2026-12-26" };
    expect(contenuRepris(p, "2026-12-26")).toEqual(p);
    expect(contenuRepris(p, "2026-12-27")).toEqual({ ...p, eventStartDate: null, eventEndDate: null });
    expect(contenuRepris({ eventStartDate: null, eventEndDate: null }, "2026-12-27")).toEqual({
      eventStartDate: null,
      eventEndDate: null,
    });
  });
});
