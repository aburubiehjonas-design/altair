/** Audit 360°, chantier 05, tour 76 : un texte long commencé dans Administratif attend le retour sur la page (C05-141). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gardeSiCachee, gardeSiQuittee } from "@/lib/web/saisie-gardee";

describe("Administratif : saisie gardée", () => {
  it.each([
    "postes/nouvelle",
    "postes/abc/modifier",
    "securite",
    "documents",
    "annuaire",
    "ventes",
    "pannes",
    "pannes/abc",
  ])("/administratif/%s : un onglet touché par erreur n'efface rien", (p) => {
    expect(gardeSiQuittee(`/administratif/${p}`)).toBe(true);
    expect(gardeSiCachee(`/administratif/${p}`)).toBe(true);
  });
  it.each(["", "/controles/hygiene", "/objectif"])(
    "/administratif%s : rien à rédiger, ou accord à redonner, rien n'est gardé",
    (p) => {
      expect(gardeSiQuittee(`/administratif${p}`)).toBe(false);
    },
  );
  it("la panne que l'on signale attend aussi, photo prise ou non", () => {
    expect(gardeSiCachee("/maintenance/panne")).toBe(true);
    expect(gardeSiQuittee("/maintenance/pannes/abc")).toBe(false);
  });
});

it("fenêtres d'Administratif : leur titre est lisible par la garde, qui dit laquelle rouvrir", () => {
  for (const f of ["annuaire/contact-dialog.tsx", "ventes/edit-dialog.tsx"])
    expect(readFileSync(`src/app/(app)/administratif/${f}`, "utf8")).toMatch(/<dialog[^>]*aria-label=/);
});

/** La garde reconnaît une fiche à ses champs cachés « …id » : sans lui, deux questions se confondaient (C05-143). */
it("QCM : le texte gardé d'une question ne peut pas revenir dans une autre", () => {
  const code = readFileSync("src/app/(app)/administratif/ventes/qcm/questions.tsx", "utf8");
  expect(code).toContain("questionId: draft.key");
});
