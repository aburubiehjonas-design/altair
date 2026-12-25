import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONNECTORS } from "@/lib/integrations/registry";

const page = (p: string) => readFileSync(`src/app/(app)/${p}/page.tsx`, "utf8");

describe("pages Google, tour 38", () => {
  it("compte Google : jamais « rien n'est écrit », puisqu'ALTAIR publie les réponses validées", () => {
    const src = page("connect/[provider]");
    expect(src).toMatch(/provider === "google_account"\s*\? "ALTAIR n'écrit sur Google que ce que vous avez validé/);
    const google = CONNECTORS.find((x) => x.provider === "google_account")!;
    expect(src).toContain('s.replace(/https?:\\/\\/([^\\s/;,)]+)[^\\s;)]*/g, "$1")');
    expect(google.dataScope).not.toMatch(/v\d+\.\d+/);
  });

  it("rythme des actualités : le choix non coché est replié, sans soulignement dans la classe (lu comme une espace)", () => {
    const hidden = page("reputation/actualites/reglages").match(/group-has-\S+quand:hidden/g)!;
    expect(hidden).toHaveLength(2);
    for (const c of hidden) expect(c).not.toContain("_");
  });
});
