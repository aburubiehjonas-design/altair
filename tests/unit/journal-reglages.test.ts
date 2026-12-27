import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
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

  it("C07-138 : aucune action écrite par le logiciel n'est « autre action » ni un simple « enregistrement »", () => {
    const actions = new Set<string>();
    for (const f of readdirSync("src/lib/services", { recursive: true, encoding: "utf8" })) {
      if (!f.endsWith(".ts")) continue;
      const src = readFileSync(`src/lib/services/${f}`, "utf8");
      for (const m of src.matchAll(/\baction:\s*(?:[^,;{}]*?\?\s*)?"([a-z_]+(?:\.[a-z_]+)+)"(?:\s*:\s*"([a-z_.]+)")?/g))
        for (const a of [m[1], m[2]]) if (a?.includes(".")) actions.add(a);
    }
    expect(actions.size).toBeGreaterThan(700);
    const flous = [...actions].filter((a) => {
      const d = describeAction(a);
      return !d.known || / : enregistrement$/.test(d.label);
    });
    expect(flous).toEqual([]);
  });
});
