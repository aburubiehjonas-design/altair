import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { FIELD } from "@/lib/compliance/journal-fields";
import { describeAction, journalSummary } from "@/lib/compliance/journal-labels";

/** C07-136 (audit 360°, 26/12/2026) : le journal nomme le réglage changé, jamais « enregistrement » ni « autre information ». */
describe("journal des réglages", () => {
  it.each([
    ["employer.update", { urssafNumber: "1" }, "numéro URSSAF"],
    ["purchase_settings.update", { riseThresholdPct: "5" }, "seuil de hausse de prix (%)"],
    ["stock.rotation_settings_saved", { overstockDays: 9 }, "seuil de surstock (jours)"],
    ["google_post.settings_save", { perWeek: 2 }, "publications par semaine"],
    ["company.update", { taxSettings: {} }, "paramètres de l'impôt"],
    ["review.policy", { tone: "sobre" }, "ton des réponses"],
  ])("%s", (action, after, attendu) => {
    const before = Object.fromEntries(Object.keys(after).map((k) => [k, null]));
    const ligne = journalSummary({ action, before, after });
    expect(ligne).toContain(attendu);
    expect(ligne).not.toContain("autre information");
    expect(describeAction(action).label).not.toMatch(/enregistrement/);
  });

  it("chaque mention employeur a son nom français", () => {
    const src = readFileSync("src/lib/team/mentions-restaurant.ts", "utf8");
    const mentions = [...src.matchAll(/"((?:urssaf|occupational|video|mobility)\w*)"/g)].map((m) => m[1]!);
    expect(mentions.length).toBeGreaterThan(3);
    expect(mentions.filter((m) => !Object.hasOwn(FIELD, m))).toEqual([]);
  });
});
