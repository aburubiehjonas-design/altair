import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";
import { nommer } from "@/lib/web/replis";

/** Audit 360°, chantier 11, lot 16 : on ouvrait la 40e ligne d'une liste, on revenait, et tout recommençait. */
describe("le retour en arrière retrouve la page comme on l'a laissée", () => {
  it("reconnaît un repli à son titre et à son rang, même si le nombre affiché a changé", () => {
    expect(nommer(["Voir la suite (12)", "Exporter", "Voir la suite (3)"])).toEqual([
      "Voir la suite ()#0",
      "Exporter#0",
      "Voir la suite ()#1",
    ]);
    expect(nommer(["Voir la suite (11)"])[0]).toBe(nommer(["Voir la suite (12)"])[0]);
  });

  it("est branché dans la mise en page et dans les listes qu'on déroule", () => {
    const lit = (f: string) => readFileSync(f, "utf8");
    expect(lit("src/app/(app)/layout.tsx")).toContain("<KeepFolds />");
    for (const f of [
      "src/components/ui/phone-more.tsx",
      "src/app/(app)/achats/controle/order-cards.tsx",
      "src/app/(app)/administratif/annuaire/directory-list.tsx",
      "src/app/(app)/achats/catalogue/liste-produits.ts",
    ])
      expect(lit(f), f).toContain("useRetrouve");
    expect(lit("src/components/ui/use-staged.ts")).toContain("estUnRetour()");
  });
});

/** Réseau lent : 354 envois touchés deux fois, trois endroits où le bouton ne montrait rien pendant l'attente. */
describe("un formulaire branché directement sur une action montre qu'il attend", () => {
  it.each([
    ["src/app/(app)/cadre-bandeaux.tsx", "annonceErreursLueAction"],
    ["src/app/(app)/haccp/nettoyage/plan/boutons.tsx", "moveCleaningAction"],
    ["src/app/(app)/planning/bande-heures/page.tsx", "toggleHourBankAction"],
  ])("%s", (f, action) => {
    const blocs = lirePage(f)
      .split("<form")
      .filter((b) => b.includes(`action={${action}}`));
    expect(blocs.length).toBeGreaterThan(0);
    for (const b of blocs) expect(b.split("</form>")[0]).toContain("<FormPending />");
  });
});
