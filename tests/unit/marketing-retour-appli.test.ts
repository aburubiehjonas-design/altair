import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// Appli MARKETING, tour 25 : au retour dans l'appli, les listes se relisent ; les écrans où l'on écrit gardent leur version.
const lire = (f: string) => readFileSync(f, "utf8");

describe("Retour dans l'appli MARKETING", () => {
  it.each([
    "src/app/(app)/marketing-aujourdhui/page.tsx",
    "src/app/(app)/reputation/page.tsx",
    "src/app/(app)/reputation/actualites/page.tsx",
    "src/app/(app)/xiaohongshu/page.tsx",
    "src/components/social/network-views.tsx",
  ])("%s se relit", (f) => expect(lire(f)).toContain("<FreshMarketing />"));

  it.each([
    "src/app/(app)/reputation/[id]/page.tsx",
    "src/app/(app)/reputation/actualites/[id]/page.tsx",
    "src/app/(app)/reputation/layout.tsx",
  ])("%s ne se relit pas pendant l'écriture", (f) => expect(lire(f)).not.toContain("FreshMarketing"));
});
