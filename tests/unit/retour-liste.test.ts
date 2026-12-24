import { describe, expect, it } from "vitest";
import { adresseRetour } from "@/lib/web/retour-liste";

describe("« ‹ Google » depuis un avis (appli MARKETING, tour 16)", () => {
  it("rouvre la liste avec son filtre et sa page, sur l'avis quitté", () => {
    expect(adresseRetour("/reputation", "/reputation/abc", { path: "/reputation", search: "?f=a_repondre&p=2" })).toBe(
      "/reputation?f=a_repondre&p=2#avis-abc",
    );
  });
  it("ouvre la page normale si l'on vient d'ailleurs", () => {
    expect(adresseRetour("/reputation", "/reputation/abc", null)).toBe("/reputation");
    expect(adresseRetour("/reputation", "/reputation/abc", { path: "/notifications", search: "?p=2" })).toBe(
      "/reputation",
    );
    expect(adresseRetour("/equipe", "/equipe/abc", { path: "/equipe", search: "?q=a" })).toBe("/equipe");
  });
});
