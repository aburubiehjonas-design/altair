import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const HACCP = "src/app/(app)/haccp";
const ecrans = readdirSync(HACCP, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));

describe("appli HACCP sur un écran bas (téléphone couché, clavier ouvert), tour 17", () => {
  it("aucune barre collée en bas ne cache les champs", () => {
    const collees = ecrans.flatMap((f) =>
      readFileSync(join(HACCP, f), "utf8")
        .split("\n")
        .filter((l) => /\bsticky\b[^"`]*\bbottom-/.test(l))
        .map((l) => ({ f, ok: l.includes("[@media(max-height:520px)]:static") })),
    );
    expect(collees.length).toBeGreaterThanOrEqual(3);
    expect(collees.filter((c) => !c.ok)).toEqual([]);
  });

  it("« Qui êtes-vous ? » s'ouvre en haut, et la page qui suit aussi", () => {
    expect(readFileSync("src/app/tablette/haccp-who-bar.tsx", "utf8")).toContain("<HautDePage />");
    expect(readFileSync("src/components/haccp/haut-de-page.tsx", "utf8")).toMatch(/haut\(\);\s*return haut;/);
  });
});
