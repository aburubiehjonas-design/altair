import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lire = (p: string) => readFileSync(p, "utf8");

describe("direction transférée (C07-175)", () => {
  it("la page de connexion dit pourquoi la personne est déconnectée", () => {
    const arrivee = lire("src/app/(app)/administration/member-actions.ts").match(
      /transferOwnershipAction[\s\S]*?redirect\("\/login\?direction=(\w+)"\)/,
    )?.[1];
    expect(arrivee).toBeTruthy();
    expect(lire("src/app/login/page.tsx")).toContain(`direction === "${arrivee}"`);
  });
});
