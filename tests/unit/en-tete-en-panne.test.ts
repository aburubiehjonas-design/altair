import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Audit 360°, chantier 08, tour 31 : une seule table illisible (cloche, menu personnalisé) faisait tomber toutes les pages.
const LAYOUT = readFileSync("src/app/(app)/layout.tsx", "utf8");

describe("en-tête du site › un accessoire en panne ne bloque pas la page", () => {
  it.each([
    "unreadNotificationCount(s.ctx)",
    "seenRelease(s.ctx.userId)",
    "requestMyEmployee(s.ctx)",
    "requestDashboardLayout(s.ctx)",
    "organizationSwitchGroups(s)",
  ])("%s a une limite de temps et une valeur de repli", (call) => {
    // Limite de temps ajoutée au tour 68 : une table occupée retenait toutes les pages.
    const uses = LAYOUT.split(`dansLeDelai(${call})`).slice(1);
    expect(uses.length).toBeGreaterThan(0);
    expect(uses.length).toBe(LAYOUT.split(call).length - 1);
    for (const after of uses) expect(after.trimStart().startsWith(".catch(logged(")).toBe(true);
  });
});
