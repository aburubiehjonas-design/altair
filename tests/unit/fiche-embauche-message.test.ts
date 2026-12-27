import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FicheNotices } from "@/app/(app)/equipe/[id]/fiche-notices";
import type { EmployeeView } from "@/app/(app)/equipe/[id]/view-data";

const said = (email: string | null, kind = "cdi") =>
  renderToStaticMarkup(
    createElement(FicheNotices, {
      v: { sp: { "embauche-rapide": "sans-acces" }, e: { email }, contracts: [{ kind }] } as unknown as EmployeeView,
    }),
  );

describe("message après une embauche rapide sans accès", () => {
  it("ne réclame pas un e-mail déjà saisi", () => {
    expect(said("alex@exemple.test")).not.toContain("Sans e-mail");
    expect(said("alex@exemple.test")).toContain("onglet Accès");
    expect(said(null)).toContain("Sans e-mail");
  });

  it("ne réclame la DPAE qu'à qui elle s'applique", () => {
    expect(said(null)).toContain("Pensez à la DPAE");
    expect(said(null, "stage")).not.toContain("Pensez à la DPAE");
    expect(said(null, "stage")).toContain("convention de stage");
  });
});
