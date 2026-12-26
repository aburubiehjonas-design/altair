import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contentSchema } from "@/lib/services/marketing/google-posts";

const APP = "src/app/(app)/reputation";
describe("un texte collé n'est jamais coupé sans le dire (appli MARKETING, tour 34)", () => {
  it("les zones de texte qui partent en ligne laissent le serveur compter et refuser", () => {
    const zone = (f: string, name: string) => {
      const t = [...readFileSync(f, "utf8").matchAll(/<textarea[\s\S]*?\/>/g)].map((m) => m[0]);
      return t.find((x) => x.includes(`name="${name}"`))!;
    };
    for (const [f, name] of [
      ["src/components/social/engagement-views.tsx", "message"],
      ["src/components/social/network-views.tsx", "about"],
      [`${APP}/[id]/reponse.tsx`, "text"],
      [`${APP}/actualites/post-fields.tsx`, "offerTerms"],
    ] as const) {
      expect(zone(f, name), `${f} ${name}`).toBeTruthy();
      expect(zone(f, name), `${f} ${name}`).not.toContain("maxLength");
    }
    // Réponses par note : le serveur refuse (checkTemplate), la zone ne coupe pas.
    const reponses = readFileSync(`${APP}/reponses/page.tsx`, "utf8");
    expect(reponses).toContain("name={`text_${k}`}");
    expect(reponses).not.toContain("maxLength={1000}");
  });
  it("conditions d'une offre trop longues : refus en français, avec la limite", () => {
    const r = contentSchema.safeParse({ topicType: "OFFER", summary: "x", offerTerms: "a".repeat(2001) });
    expect(r.error?.issues[0]?.message).toMatch(/Conditions trop longues : 2 000 caractères/);
  });
});
