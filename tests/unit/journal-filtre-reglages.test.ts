import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { moduleOfAction } from "@/lib/compliance/journal-labels";
import { ACTIONS_REGLAGES } from "@/lib/compliance/journal-reglages";

const code = readdirSync("src/lib/services", { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".ts"))
  .map((f) => readFileSync(`src/lib/services/${f}`, "utf8"))
  .join("\n");

it("C07-296 : une action qui enregistre des réglages est dans le filtre « Réglages » du journal", () => {
  const ecrites = [...code.matchAll(/action:[^\n]*?"([a-z_]+(?:\.[a-z_]+)+)"/g)].map((m) => m[1]!);
  const reglages = ecrites.filter((a) => /settings?(_save|_saved|\.save|\.reset)?$|\.configure$|_mode$/.test(a));
  expect(reglages.length).toBeGreaterThan(20);
  // Réglages de l'équipe ALTAIR : dans son propre journal.
  const manquantes = [...new Set(reglages)].filter((a) => !a.startsWith("platform.") && !ACTIONS_REGLAGES.includes(a));
  expect(manquantes).toEqual([]);
});

it("chaque action du filtre existe dans le code et garde son module d'origine", () => {
  expect(ACTIONS_REGLAGES.filter((a) => !code.includes(`"${a}"`))).toEqual([]);
  expect(new Set(ACTIONS_REGLAGES).size).toBe(ACTIONS_REGLAGES.length);
  expect(ACTIONS_REGLAGES.filter((a) => moduleOfAction(a) === "autres")).toEqual([]);
});
