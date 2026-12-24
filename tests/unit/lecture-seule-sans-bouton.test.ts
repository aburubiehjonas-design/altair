import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActionForm } from "@/components/ui/action-form";

/** Audit 360°, chantier 11, lot 14 : le comptable voyait « Enregistrer les objectifs », qui menait à « Accès refusé ». */
describe("formulaire en lecture seule", () => {
  const rendu = (submit: string | null) =>
    renderToStaticMarkup(
      createElement(ActionForm, {
        action: async (s) => s,
        submit,
        children: createElement("input", { name: "ca", disabled: submit === null }),
      }),
    );

  it("montre les champs sans bouton d'envoi", () => {
    expect(rendu(null)).toContain('name="ca"');
    expect(rendu(null)).not.toContain('type="submit"');
  });

  it("garde le bouton quand on peut enregistrer", () => {
    expect(rendu("Enregistrer")).toContain('type="submit"');
  });
});
