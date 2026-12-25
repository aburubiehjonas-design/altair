/** Audit 360°, chantier 05, tour 36 : pages Administratif plus claires, sans rien retirer. Données fictives. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ActivityForm } from "@/app/(app)/administratif/controles/activity-form";
import { GapChart } from "@/app/(app)/administratif/objectif/parts";
import { SheetForm, type SheetDraft } from "@/app/(app)/administratif/postes/sheet-form";
import { ACTIVITY_QUESTIONS, type Activity } from "@/lib/administratif/catalogue";
import { SHEET_SECTIONS } from "@/lib/administratif/job-sheets";

vi.mock("@/app/(app)/administratif/controles/actions", () => ({ saveActivityAction: vi.fn() }));
vi.mock("@/app/(app)/administratif/postes/actions", () => ({ saveSheetAction: vi.fn() }));
vi.mock("@/app/(app)/administratif/admin-shell", () => ({ AdminShell: () => null }));

const sheet = (sections: SheetDraft["sections"]) =>
  renderToStaticMarkup(
    <SheetForm
      draft={{ id: null, title: "", team: "Salle", positions: [], mission: "", sections, pdfName: null }}
      mode="ecrire"
      establishmentId="e"
      teams={["Salle"]}
      positions={[]}
    />,
  );

describe("Administratif, tour 36", () => {
  it("fiche de poste : une case vide est courte et montre un exemple, une case remplie montre tout son texte", () => {
    const empty = sheet({});
    expect(empty.match(/<textarea[^>]*rows="2"/g)).toHaveLength(SHEET_SECTIONS.length + 1);
    expect(empty.match(/placeholder="Ex\. : /g)).toHaveLength(SHEET_SECTIONS.length);
    const tasks = ["Un", "Deux", "Trois", "Quatre", "Cinq", "Six", "Sept"];
    expect(sheet({ avant: tasks })).toMatch(/<textarea[^>]*name="avant"[^>]*rows="7"/);
  });
  it("Mon activité : repliée, elle dit combien de réponses manquent ; complète, elle propose de modifier", () => {
    const flags = (v: boolean | null) =>
      Object.fromEntries(ACTIVITY_QUESTIONS.map((q) => [q.flag, v])) as unknown as Activity;
    const form = (activity: Activity) =>
      renderToStaticMarkup(
        <ActivityForm establishmentId="e" kind="brasserie" activity={activity} editable kindEditable />,
      );
    const todo = form(flags(null));
    expect(todo).not.toMatch(/<details[^>]* open/);
    expect(todo).toContain(`${ACTIVITY_QUESTIONS.length} réponses à donner`);
    expect(todo).toContain("Répondre");
    expect(form(flags(true))).toContain("Modifier");
    expect(form(flags(true))).not.toContain("à donner");
  });
  it("écart à l'objectif : toutes les barres partent de la même ligne, même quand un libellé passe à la ligne", () => {
    const chart = (label: string) =>
      renderToStaticMarkup(
        <GapChart
          label="Écart"
          rows={[
            { label, gap: "10.00" },
            { label: "30", gap: "-5.00" },
          ]}
        />,
      );
    expect(chart("16 au 22").match(/h-9 sm:h-auto/g)).toHaveLength(2);
    expect(chart("Lun")).not.toContain("h-9 sm:h-auto");
  });
});
