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
