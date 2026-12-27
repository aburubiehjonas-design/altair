import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lire = (f: string) => readFileSync(f, "utf8");

describe("un geste sur une ligne répond toujours (appli HACCP, tour 102)", () => {
  it("la réponse d'un formulaire disparu avec sa ligne s'affiche en bas de l'écran", () => {
    const garde = lire("src/components/ui/action-gardee.ts");
    expect(garde).toContain("if (said && gone.current) tell(said)");
    expect(garde).toContain("if (unseen.current) tell(unseen.current)");
  });
  it("annuler une saisie et les formulaires communs passent par cette garde", () => {
    for (const f of ["src/app/(app)/haccp/cancel-form.tsx", "src/components/ui/action-form.tsx"]) {
      expect(lire(f)).toContain("useActionGardee(action");
      expect(lire(f)).not.toContain("useActionState(");
    }
  });
  it("archiver ou réactiver une liste de contrôle rend un message", () => {
    const page = lire("src/app/(app)/haccp/checklists/page.tsx");
    expect(page).not.toContain("<form action={archiveChecklistTemplateAction}");
    expect(page.match(/action=\{archiveChecklistTemplateAction\}/g)).toHaveLength(2);
  });
});

describe("les autres gestes qui font disparaître leur formulaire (tour 107)", () => {
  const H = "src/app/(app)/haccp/";
  it.each([
    ["pms/forms.tsx", "savePmsSettingsAction, undefined, vu"],
    ["refroidissement/method-forms.tsx", "archiveCoolingMethodAction, undefined, vu"],
    ["thermometres/thermo-forms.tsx", "retireThermometerAction"],
    ["controleur/share-form.tsx", "revokeHaccpShareAction"],
  ])("%s garde la réponse", (f, action) => {
    expect(lire(H + f)).toContain(`useActionGardee(${action})`);
  });
});

describe("« Terminer » une remise en température garde la réponse ET l'heure de la mesure (C01-322 + tour 107)", () => {
  it("la même garde, sans attendre une requête en suspens", () => {
    const f = lire("src/app/(app)/haccp/temperatures-produit/product-temp-forms.tsx");
    expect(f).toMatch(/useEnvoiGardee\(async[\s\S]*finishProductTempAction\(p, f\)/);
    const garde = lire("src/components/ui/action-gardee.ts");
    expect(garde.match(/note\(r\)/g)).toHaveLength(2);
  });
});

describe("« Terminer » montre le résultat (tour 108)", () => {
  it.each(["refroidissement", "temperatures-produit"])("%s remonte jusqu'à « Conforme » ou « Non conforme »", (p) => {
    expect(lire(`src/app/(app)/haccp/${p}/page.tsx`)).toContain("<ResultatVisible key={fin.id}>");
  });
});

describe("« Enregistrer » qui ramène à la liste le dit (tour 109)", () => {
  it.each(["equipements", "nettoyage/plan", "checklists"])("%s", (p) => {
    expect(lire("src/app/(app)/haccp/actions.ts")).toMatch(new RegExp(`redirect\\(\`/haccp/${p}\\?e=[^\`]*&fait=1\``));
    expect(lire(`src/app/(app)/haccp/${p}/page.tsx`)).toContain('sp.fait === "1" && <DitEnregistre');
  });
});
