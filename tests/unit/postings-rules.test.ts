import { describe, expect, it } from "vitest";
import { POSTINGS, POSTING_DISCLAIMER, TO_COMPLETE, postingState, renderPostingBody } from "@/lib/compliance/postings";

describe("affichages : règles (v0.94)", () => {
  it("catalogue cohérent : codes uniques, chaque {champ} du corps est déclaré", () => {
    expect(new Set(POSTINGS.map((p) => p.code)).size).toBe(POSTINGS.length);
    for (const p of POSTINGS) {
      const keys = new Set(p.fields.map((f) => f.key));
      for (const line of p.body) for (const m of line.matchAll(/\{(\w+)\}/g)) expect(keys.has(m[1]!), `${p.code}.${m[1]}`).toBe(true);
    }
  });
  it("aucun texte de loi, montant, délai ni mot « obligatoire » inventé", () => {
    const all = JSON.stringify(POSTINGS).toLowerCase();
    expect(all).not.toMatch(/article [lrd]?\d|amende|€|obligatoire|\d+ jours?/);
    expect(POSTING_DISCLAIMER).toMatch(/à valider par un professionnel/);
  });
  it("champ vide → « À compléter » ; états", () => {
    const m = POSTINGS.find((p) => p.code === "mediation")!;
    expect(renderPostingBody(m, { mediateur: "X" })).toEqual(["Médiateur : X", `Coordonnées : ${TO_COMPLETE}`]);
    expect(postingState(m, null)).toBe("a_preparer");
    expect(postingState(m, { values: { mediateur: "X" }, hasPhoto: false, validatedAt: null })).toBe("a_completer");
    expect(postingState(m, { values: { mediateur: "X", coordonnees: "Y" }, hasPhoto: false, validatedAt: null })).toBe("prete");
    expect(postingState(m, { values: {}, hasPhoto: true, validatedAt: null })).toBe("installee");
    expect(postingState(m, { values: {}, hasPhoto: true, validatedAt: new Date() })).toBe("validee");
  });
});
