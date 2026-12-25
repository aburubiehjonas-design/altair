/** Chaque page proposée par une réponse d'IA.LTAIR existe (audit 360°, tour 42, C15-376). */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const LIB = join(__dirname, "../../src/lib");
const APP = join(__dirname, "../../src/app");
const fichiers = [
  ...readdirSync(join(LIB, "ialtair")).map((f) => join(LIB, "ialtair", f)),
  ...readdirSync(join(LIB, "services/steering"))
    .filter((f) => f.startsWith("ialtair"))
    .map((f) => join(LIB, "services/steering", f)),
].filter((f) => f.endsWith(".ts"));

/** « /stocks/inventaires » : une page écrite, sans adresse calculée ni guide de l'Aide. */
const adresses = [
  ...new Set(
    fichiers.flatMap((f) =>
      [
        ...readFileSync(f, "utf8").matchAll(/href: "(\/[a-z0-9/-]+)(?:[?#][^"]*)?"|lienSite\(d, "(\/[a-z0-9/-]+)"/g),
      ].map((m) => m[1] ?? m[2]!),
    ),
  ),
].filter((a) => !a.startsWith("/aide/"));
const existe = (adresse: string) =>
  ["(app)", "", "(site)", "(public)"].some((g) => existsSync(join(APP, g, adresse, "page.tsx")));

describe("liens d'IA.LTAIR", () => {
  it("trouve les adresses écrites dans les réponses", () => expect(adresses.length).toBeGreaterThan(60));
  it.each(adresses)("%s mène à une page", (adresse) => expect(existe(adresse)).toBe(true));
});
