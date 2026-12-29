import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { changedFields, journalSummary, sansChangement } from "@/lib/compliance/journal-labels";

const lire = (f: string) => readFileSync(f, "utf8");

describe("journal : réglage fin des accès (C07-148)", () => {
  const base = { added: [], removed: [] };

  it("nomme les droits retirés et ajoutés, jamais leur code", () => {
    expect(changedFields(base, { added: ["bank.view"], removed: ["stock.manage"] }).names).toEqual([
      "droit ajouté (Voir la banque et la trésorerie)",
      "droit retiré (Inventaires et mouvements de stock)",
    ]);
  });

  it("un droit ajouté puis repris est dit retiré, et l'inverse", () => {
    expect(changedFields({ added: ["bank.view"], removed: [] }, base).names[0]).toMatch(/^droit retiré/);
    expect(changedFields({ added: [], removed: ["stock.manage"] }, base).names[0]).toMatch(/^droit ajouté/);
  });

  it("au-delà de trois droits, compte les autres", () => {
    const removed = ["stock.view", "stock.manage", "recipes.view", "recipes.manage", "sales.view"];
    expect(changedFields(base, { added: [], removed }).names).toEqual([
      expect.stringMatching(/^droits retirés \(.+ ; .+ ; .+ et 2 autres\)$/),
    ]);
  });

  it("ne déduit rien quand le rôle change aussi, ni pour un autre événement", () => {
    expect(
      changedFields({ role: "chef", ...base }, { role: "rh", added: [], removed: ["stock.view"] }).names,
    ).not.toContainEqual(expect.stringMatching(/^droit/));
    expect(changedFields({ added: 1 }, { added: 2 }).names).toHaveLength(1);
  });
});

describe("journal : « Enregistrer » sans rien toucher (C07-188)", () => {
  const ligne = (action: string, before: unknown, after: unknown) => ({ action, before, after });

  it("le dit, au lieu de laisser croire à une modification", () => {
    const l = ligne("organization.module_packs", { packs: ["rh"] }, { packs: ["rh"] });
    expect(journalSummary(l)).toMatch(/ · Enregistré sans changement$/);
    expect(
      sansChangement(
        ligne("haccp_day_settings.save", { a: 1, updatedAt: "1", updatedBy: "x" }, { a: 1, updatedAt: "2" }),
      ),
    ).toBe(true);
    expect(journalSummary({ ...l, after: { packs: ["rh", "haccp"] } })).toContain("Modifié :");
  });

  it("n'affirme rien quand la valeur est cachée, incomplète, ou que ce n'est pas un réglage", () => {
    const non = (action: string, v: unknown) => expect(sansChangement(ligne(action, v, v))).toBe(false);
    non("employer.update", { info: "Réservé" });
    non("employer.update", { postalCode: "[masqué]" });
    non("employer.update", {});
    non("order.send", { status: "envoyee" });
    expect(sansChangement(ligne("employer.update", null, { a: 1 }))).toBe(false);
  });
});

describe("suppression impossible (C07-144)", () => {
  for (const quoi of ["etablissements", "societes"])
    it(`${quoi} : la raison passe avant l'archive, sans numéro d'étape`, () => {
      const t = lire(`src/app/(app)/administration/${quoi}/[id]/supprimer/page.tsx`);
      // Bloquée : la raison, puis l'archive. Possible : les étapes numérotées, seulement dans l'autre branche (C07-263).
      const [avant, raison, archive, etapes] = [
        "{blocked ? (",
        "Avant de supprimer",
        "Garder une archive",
        "<Etapes>",
      ].map((x) => t.indexOf(x));
      expect(avant).toBeGreaterThan(0);
      expect(raison).toBeGreaterThan(avant!);
      expect(archive).toBeGreaterThan(raison!);
      expect(etapes).toBeGreaterThan(archive!);
    });
});
