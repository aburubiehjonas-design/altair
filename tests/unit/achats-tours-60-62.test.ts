import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) =>
  readFileSync(p, "utf8")
    .replace(/&nbsp;/g, " ")
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ");

describe("Achats, écrans relus (C03-325 à C03-327)", () => {
  it("la page Allergènes dit la même chose que ce que lit le client", () => {
    const page = read("src/app/(app)/menus/allergenes/page.tsx");
    expect(page).toContain("jamais annoncé comme convenable : le client lit « Demandez au personnel »");
    expect(read("src/app/allergenes/[jeton]/filter.tsx")).toContain("Demandez au personnel");
  });

  it("Tarifs dit quand la liste s'arrête avant la fin des douze mois", () => {
    const page = read("src/app/(app)/fournisseurs/[id]/tarifs/page.tsx");
    expect(page).toContain("limit: HISTORY_LINES + 1");
    expect(page).toContain("changements les plus récents");
  });

  it("Mise en place : deux plats au même début de nom restent distincts au téléphone", () => {
    expect(read("src/app/(app)/menus/mise-en-place/plan-form.tsx")).not.toMatch(/\btruncate\b/);
  });
});
